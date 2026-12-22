import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type {
  DiagnosticsChangeRequest,
  DiagnosticsChangeResult,
  GatewayFrameType,
  StoryVariablesResetOutcome,
} from "@apeyron-engineering/shared-types";
import { ServerService } from "engine/modules/core";
import { TenantContextService, TenantService } from "engine/modules/tenancy";
import {
  DISPATCH_BUS,
  type DispatchBus,
  gatewayFrame,
  parseDiagnosticsChange,
  serverFileChangesAvailability,
  SESSION_REGISTRY,
  type SessionRegistry,
} from "engine/modules/gateway";
import { IntentRepository } from "engine/modules/intent/database/repositories/intent.repository.ts";
import type { IntentResult, IntentStatus } from "engine/modules/intent/database/entities/intent.entity.ts";
import {
  INTENT_CATALOG,
  serverFileIntentParams,
  serverFileIntentType,
  type ControlIntentType,
} from "engine/modules/intent/domain/intent.catalog.ts";
import type { CreateIntentDto } from "engine/modules/intent/dtos/create-intent.dto.ts";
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

function unavailableReason(online: boolean, target: string): string {
  if (online) return "module-unavailable";
  return target === "player" ? "server-offline" : "SERVER_OFFLINE";
}

@Injectable()
export class IntentService {
  private readonly logger = new Logger(IntentService.name);

  constructor(
    private readonly intents: IntentRepository,
    private readonly servers: ServerService,
    private readonly ctx: TenantContextService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
    private readonly preflights: IntentPreflightRegistry,
    private readonly tenants: TenantService,
  ) {}

  async create(dto: CreateIntentDto): Promise<{ id: string; status: IntentStatus }> {
    const def = INTENT_CATALOG[dto.type];
    if (def.refusedInSupportMode && this.ctx.isSupport()) {
      throw new ForbiddenException("This action is unavailable in Tenant Support Mode.");
    }

    const server = await this.servers.findById(dto.serverId);
    if (!server) throw new NotFoundException("Server not found");

    const params = def.validate(dto.params ?? {});
    if (def.target === "player" && !dto.targetUuid) {
      throw new BadRequestException("targetUuid is required for player intents.");
    }
    if (def.target !== "player" && dto.targetUuid !== undefined) {
      throw new BadRequestException("targetUuid is not allowed for map intents.");
    }

    const session = await this.registry.get(dto.serverId);
    const online = session !== null;
    const moduleAvailable = session?.moduleHealth?.loaded.includes(def.requiredModule) === true;
    const preflightError = await this.preflights.run(dto.type, {
      serverId: dto.serverId,
      targetUuid: dto.targetUuid ?? null,
      params,
    });
    const dispatchable = online && moduleAvailable && preflightError === null;

    const actorUserId = this.ctx.getUserId();
    if (!actorUserId) {
      throw new InternalServerErrorException("No acting principal resolved for this request");
    }

    const row = await this.intents.record({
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
            error: preflightError ?? unavailableReason(online, def.target),
          },
      settledAt: dispatchable ? null : new Date(),
    });

    if (dispatchable) {
      const payload = def.buildPayload(row);
      const delivered = await this.bus.publish(dto.serverId, gatewayFrame(row.type as GatewayFrameType, payload));
      if (!delivered) {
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

  async dispatchApprovedFileChange(
    serverId: string,
    actorUserId: string,
    rawChange: unknown,
  ): Promise<{ id: string; status: IntentStatus }> {
    const change = parseDiagnosticsChange(rawChange);
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const tenant = await this.tenants.findActive(this.ctx.requireTenantId());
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
      const rejected = await this.intents.record({
        ...decision,
        status: "rejected",
        result: { ok: false, error: FILE_CHANGE_REJECTIONS[availability] },
        settledAt: new Date(),
      });
      return { id: rejected.id, status: rejected.status };
    }

    const row = await this.intents.record({ ...decision, status: "approved", result: null, settledAt: null });
    await this.intents.markDispatched(row.id);
    const request: DiagnosticsChangeRequest = { intentId: row.id, change };
    const delivered = await this.bus.publish(serverId, gatewayFrame("diagnostics.change.request", request));
    if (!delivered) {
      this.logger.warn(
        `Intent ${row.id} (${row.type}) was not delivered to server ${serverId}; awaiting the disconnect sweep.`,
      );
    }
    return { id: row.id, status: "dispatched" };
  }

  async settleFileChange(serverId: string, report: DiagnosticsChangeResult): Promise<void> {
    const applied = report.outcome === "applied";
    const affected = await this.intents.settleDispatched(
      { id: report.intentId, serverId, fileChange: true },
      {
        status: applied ? "acked" : "failed",
        result: {
          ok: applied,
          error: applied ? null : report.outcome,
          outcome: report.outcome,
          sha256: report.sha256 ?? null,
          backupId: report.backupId ?? null,
        },
      },
    );
    if (affected > 0) this.logger.log(`Intent ${report.intentId} settled ${report.outcome}.`);
  }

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

  async findDispatchContext(intentId: string): Promise<{
    serverId: string;
    type: ControlIntentType;
    targetUuid: string | null;
    params: Record<string, unknown>;
  } | null> {
    const row = await this.intents.findById(intentId);
    if (!row || !isControlIntentType(row.type)) return null;
    return { serverId: row.serverId, type: row.type, targetUuid: row.targetUuid, params: row.params };
  }

  async settle(
    serverId: string,
    intentId: string,
    ok: boolean,
    error?: string,
    details: { outcome?: string | StoryVariablesResetOutcome; from?: string; to?: string } = {},
  ): Promise<void> {
    const result =
      details.outcome !== undefined || details.from !== undefined || details.to !== undefined
        ? {
            ok,
            error: error ?? null,
            outcome: details.outcome ?? null,
            from: details.from ?? null,
            to: details.to ?? null,
          }
        : { ok, error: error ?? null };
    const affected = await this.intents.settleDispatched(
      { id: intentId, serverId, fileChange: false },
      { status: ok ? "acked" : "failed", result },
    );
    if (affected > 0) {
      const errorSuffix = error ? ` (${error})` : "";
      this.logger.log(`Intent ${intentId} settled ${ok ? "acked" : "failed"}${errorSuffix}.`);
    }
  }

  async failInFlight(serverId: string): Promise<void> {
    const affected = await this.intents.failDispatchedOnServer(serverId);
    if (affected > 0) {
      this.logger.log(`Failed ${affected} in-flight intent(s) for server ${serverId} on disconnect.`);
    }
  }
}
