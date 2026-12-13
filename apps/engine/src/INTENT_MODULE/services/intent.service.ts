import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { In, Not } from "typeorm";
import type {
  DiagnosticsChangeRequest,
  DiagnosticsChangeResult,
  GatewayFrameType,
  StoryVariablesResetOutcome,
} from "@apeyron-engineering/shared-types";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantRepository } from "../../TENANCY_MODULE/database/repositories/tenant.repository.ts";
import {
  parseDiagnosticsChange,
  serverFileChangesAvailability,
} from "../../GATEWAY_MODULE/services/server-diagnostics.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "../../GATEWAY_MODULE/ports/session-registry.port.ts";
import { gatewayFrame } from "../../GATEWAY_MODULE/gateway.constants.ts";
import { IntentRepository } from "../database/repositories/intent.repository.ts";
import type { IntentResult, IntentStatus } from "../database/entities/intent.entity.ts";
import {
  INTENT_CATALOG,
  SERVER_FILE_INTENT_TYPES,
  serverFileIntentParams,
  serverFileIntentType,
  type ControlIntentType,
} from "../domain/intent.catalog.ts";
import type { CreateIntentDto } from "../dtos/create-intent.dto.ts";
import { IntentPreflightRegistry } from "./intent-preflight.registry.ts";

const MAX_SETTLE_WAIT_MS = 10_000;
const SETTLE_POLL_MS = 100;

const FILE_CHANGE_REJECTIONS = {
  offline: "server-offline",
  module_missing: "module-unavailable",
  unsupported: "capability-unavailable",
} as const;

function isControlIntentType(type: string): type is ControlIntentType {
  return Object.hasOwn(INTENT_CATALOG, type);
}

/**
 * The dispatcher and the ledger's writer — the minimal ADR-0011 control plane, sized to
 * operator single-party moderation (ADR-0033).
 *
 * ## The order is the contract (ADR-0011)
 *
 * `create` writes the audit row BEFORE it dispatches. Recording first means the worst case is a
 * row with no outcome — a question we can investigate — never an effect with no row. A target on
 * an OFFLINE server is written `rejected` and NEVER dispatched (its terminal state), mirroring
 * the `region-deploy` template's "false = offline" handling and B1's own rule.
 *
 * ## Type-keyed, never type-branched
 *
 * `create` looks the type up in `INTENT_CATALOG` and calls its `validate` / `buildPayload`. There
 * is no `switch (type)` here — adding a fifth type is a catalog entry (ADR-0011 DoD).
 *
 * ## Self-authorising, v1 (ADR-0033)
 *
 * A human tenant-`ADMIN` acting on their own tenant's server IS the grant: the row is born
 * `dispatched`, no separate approval. Server File Changes (ADR-0130) are the exception: only an
 * approval decision creates them, born `approved`. Authz is the caller's — the `TenantAdminGuard`
 * on the controller, or the approval route — and this service assumes a resolved tenant frame.
 */
@Injectable()
export class IntentService {
  private readonly logger = new Logger(IntentService.name);

  constructor(
    private readonly intents: IntentRepository,
    private readonly servers: ServerRepository,
    private readonly ctx: TenantContextService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
    private readonly preflights: IntentPreflightRegistry,
    private readonly tenants: TenantRepository,
  ) {}

  /**
   * Validate, audit, dispatch. Returns the row summary the web hook consumes: `{ id, status }`.
   *
   * Ownership is the tenant seam: `ServerRepository.findById` is tenant-scoped, so a foreign
   * server id resolves to `null` and this throws NotFound → 404, never 403 (the property the
   * isolation fence holds — a 403 would confirm the id exists).
   */
  async create(
    dto: CreateIntentDto,
  ): Promise<{ id: string; status: IntentStatus }> {
    // 0) A type the catalog flags as person-bound is refused in Tenant Support Mode, like
    //    `TenantSupportWriteGuard` refuses a route. Keyed by the flag, never by the type name.
    const def = INTENT_CATALOG[dto.type];
    if (def.refusedInSupportMode && this.ctx.isSupport()) {
      throw new ForbiddenException("This action is unavailable in Tenant Support Mode.");
    }

    // 1) Ownership FIRST — a foreign/absent id is a 404 before anything else runs.
    const server = await this.servers.findById(dto.serverId);
    if (!server) throw new NotFoundException("Server not found");

    // 2) Per-type param validation (400 on bad params), producing the snapshot to persist.
    const params = def.validate(dto.params ?? {});
    if (def.target === "player" && !dto.targetUuid) {
      throw new BadRequestException(
        "targetUuid is required for player intents.",
      );
    }
    if (def.target !== "player" && dto.targetUuid !== undefined) {
      throw new BadRequestException(
        "targetUuid is not allowed for map intents.",
      );
    }

    // 3) Online with the module that owns this action? Decided BEFORE the write so the row's
    //    status is truthful: `dispatched` only when the runtime can consume the frame.
    const session = await this.registry.get(dto.serverId);
    const online = session !== null;
    const moduleAvailable =
      session?.moduleHealth?.loaded.includes(def.requiredModule) === true;
    const preflightError = await this.preflights.run(dto.type, {
      serverId: dto.serverId, targetUuid: dto.targetUuid ?? null, params,
    });
    const dispatchable = online && moduleAvailable && preflightError === null;

    const actorUserId = this.ctx.getUserId();
    if (!actorUserId) {
      // The guard guarantees an authenticated principal; a missing user id here is a wiring
      // bug, not a client error. A 500 (never a 404) keeps it distinct from the foreign-server
      // 404 above, so it cannot be mistaken for "bad server id" while debugging.
      throw new InternalServerErrorException(
        "No acting principal resolved for this request",
      );
    }

    // 4) Write the audit row BEFORE dispatch (ADR-0011). `save` stamps the tenant from scope.
    const row = await this.intents.save({
      serverId: dto.serverId,
      actorUserId,
      type: dto.type,
      targetUuid: dto.targetUuid ?? null,
      params,
      status: dispatchable ? "dispatched" : "rejected",
      result: dispatchable
        ? null
        : {
            ok: false,
            error: preflightError ?? (!online
              ? def.target === "player" ? "server-offline" : "SERVER_OFFLINE"
              : "module-unavailable"),
          },
      settledAt: dispatchable ? null : new Date(),
    });

    // 5) Dispatch only when the link and owning module are available. The frame TYPE equals the
    //    intent type; the catalog built the payload — no per-type branch here.
    if (dispatchable) {
      const payload = def.buildPayload(row);
      const delivered = await this.bus.publish(
        dto.serverId,
        gatewayFrame(row.type as GatewayFrameType, payload),
      );
      if (!delivered) {
        // Raced: the socket dropped between the registry read and the publish. The row stays
        // `dispatched` and will be settled `failed` by the disconnect sweep — a hanging row is
        // the one thing ADR-0011 rules out.
        this.logger.warn(
          `Intent ${row.id} (${row.type}) was not delivered to server ${dto.serverId}; ` +
            "the link dropped mid-dispatch. Awaiting the disconnect sweep.",
        );
      }
    } else {
      this.logger.log(
        `Intent ${row.id} (${row.type}) rejected: server ${dto.serverId} is ` +
          (online ? `missing module ${def.requiredModule}.` : "offline."),
      );
    }

    return { id: row.id, status: row.status };
  }

  /**
   * Record and dispatch one approved Server File Change (ADR-0130). The caller is the approval
   * decision, which has already authorized `actorUserId` as tenant ADMIN; call inside that
   * tenant's frame. A foreign server is 404, a malformed change 400, and a workspace with the
   * switch off 403 with no row.
   *
   * The row is written `approved`, then moved to `dispatched` before the frame goes out, so the
   * worst case is a dispatched row the disconnect sweep fails. `params` is the content-free
   * projection; the change itself travels only in the frame. A server that cannot take the change
   * gets a `rejected` row: `server-offline`, `module-unavailable` or `capability-unavailable`.
   */
  async dispatchApprovedFileChange(
    serverId: string,
    actorUserId: string,
    rawChange: unknown,
  ): Promise<{ id: string; status: IntentStatus }> {
    const change = parseDiagnosticsChange(rawChange);
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const tenant = await this.tenants.findActiveById(this.ctx.requireTenantId());
    if (tenant?.serverFileChangesEnabled !== true) {
      throw new ForbiddenException("Server file changes are disabled for this workspace");
    }

    const decision = {
      serverId,
      actorUserId,
      type: serverFileIntentType(change.op),
      targetUuid: null,
      params: serverFileIntentParams(change),
    };
    const availability = serverFileChangesAvailability(await this.registry.get(serverId));
    if (availability !== "available") {
      const rejected = await this.intents.save({
        ...decision,
        status: "rejected",
        result: { ok: false, error: FILE_CHANGE_REJECTIONS[availability] },
        settledAt: new Date(),
      });
      return { id: rejected.id, status: rejected.status };
    }

    const row = await this.intents.save({ ...decision, status: "approved", result: null, settledAt: null });
    await this.intents.update({ id: row.id, status: "approved" }, { status: "dispatched" });
    const request: DiagnosticsChangeRequest = { intentId: row.id, change };
    const delivered = await this.bus.publish(serverId, gatewayFrame("diagnostics.change.request", request));
    if (!delivered) {
      this.logger.warn(
        `Intent ${row.id} (${row.type}) was not delivered to server ${serverId}; awaiting the disconnect sweep.`,
      );
    }
    return { id: row.id, status: "dispatched" };
  }

  /**
   * Settle a dispatched Server File Change from `diagnostics.change.result`: `applied` acks it,
   * any other outcome fails it. Scoped to the reporting server and the file-change types, once.
   */
  async settleFileChange(serverId: string, report: DiagnosticsChangeResult): Promise<void> {
    const applied = report.outcome === "applied";
    const affected = await this.intents.update(
      { id: report.intentId, serverId, status: "dispatched", type: In([...SERVER_FILE_INTENT_TYPES]) },
      {
        status: applied ? "acked" : "failed",
        result: {
          ok: applied,
          error: applied ? null : report.outcome,
          outcome: report.outcome,
          sha256: report.sha256 ?? null,
          backupId: report.backupId ?? null,
        },
        settledAt: new Date(),
      },
    );
    if (affected > 0) this.logger.log(`Intent ${report.intentId} settled ${report.outcome}.`);
  }

  /**
   * The intent's state once it leaves `approved`/`dispatched`, or as it stands after `timeoutMs`
   * (capped at {@link MAX_SETTLE_WAIT_MS}). Call inside the intent's tenant frame.
   */
  async awaitSettled(intentId: string, timeoutMs: number): ReturnType<IntentService["getResult"]> {
    const deadline = Date.now() + Math.min(Math.max(timeoutMs, 0), MAX_SETTLE_WAIT_MS);
    for (;;) {
      const intent = await this.getResult(intentId);
      const inFlight = intent.status === "approved" || intent.status === "dispatched";
      if (!inFlight || Date.now() >= deadline) return intent;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
    }
  }

  async getResult(intentId: string): Promise<{
    id: string;
    status: IntentStatus;
    result: IntentResult | null;
  }> {
    const row = await this.intents.findById(intentId);
    if (!row) throw new NotFoundException("Intent not found");
    return { id: row.id, status: row.status, result: row.result ?? null };
  }

  /** Immutable dispatch context for module listeners reacting to an acknowledged intent. */
  async findDispatchContext(intentId: string): Promise<{
    serverId: string; type: ControlIntentType; targetUuid: string | null; params: Record<string, unknown>;
  } | null> {
    const row = await this.intents.findById(intentId);
    if (!row || !isControlIntentType(row.type)) return null;
    return { serverId: row.serverId, type: row.type, targetUuid: row.targetUuid, params: row.params };
  }

  /**
   * Settle a `dispatched` row from the plugin's `player.moderate.result` ack (via the
   * `intent.result` event). Flips it to `acked`/`failed` and stamps `result` + `settledAt` —
   * the trigger permits exactly this outcome-only update.
   *
   * Idempotent and guarded IN ONE STATEMENT: the `status = 'dispatched'` predicate on the update
   * settles a row at most once — a redelivered ack, an already-settled/`rejected`/unknown row all
   * match zero rows and change nothing. No pre-read: the update's affected count is the whole answer,
   * and skipping the read removes both a query and the read→update race. The `serverId` predicate
   * means only the server the intent was dispatched to can settle it.
   */
  async settle(
    serverId: string,
    intentId: string,
    ok: boolean,
    error?: string,
    details: { outcome?: string | StoryVariablesResetOutcome; from?: string; to?: string } = {},
  ): Promise<void> {
    const result = details.outcome !== undefined || details.from !== undefined || details.to !== undefined
      ? {
          ok, error: error ?? null,
          outcome: details.outcome ?? null,
          from: details.from ?? null,
          to: details.to ?? null,
        }
      : { ok, error: error ?? null };
    const affected = await this.intents.update(
      { id: intentId, serverId, status: "dispatched", type: Not(In([...SERVER_FILE_INTENT_TYPES])) },
      {
        status: ok ? "acked" : "failed",
        result,
        settledAt: new Date(),
      },
    );
    if (affected > 0) {
      this.logger.log(
        `Intent ${intentId} settled ${ok ? "acked" : "failed"}${error ? ` (${error})` : ""}.`,
      );
    }
  }

  /**
   * Settle every still-in-flight intent for a server as `failed` — consumed on
   * `server.disconnected`. An intent dispatched down a link that then closes unacked would
   * otherwise hang forever; the sprint DoD requires it reach a terminal state.
   */
  async failInFlight(serverId: string): Promise<void> {
    const affected = await this.intents.update(
      { serverId, status: "dispatched" },
      {
        status: "failed",
        result: { ok: false, error: "server-disconnected" },
        settledAt: new Date(),
      },
    );
    if (affected > 0) {
      this.logger.log(
        `Failed ${affected} in-flight intent(s) for server ${serverId} on disconnect.`,
      );
    }
  }
}
