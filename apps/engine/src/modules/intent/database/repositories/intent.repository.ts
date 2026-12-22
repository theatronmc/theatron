import { Injectable } from "@nestjs/common";
import { DataSource, In, Not, type DeepPartial } from "typeorm";
import { Intent, type IntentResult, type IntentStatus } from "engine/modules/intent/database/entities/intent.entity.ts";
import { SERVER_FILE_INTENT_TYPES } from "engine/modules/intent/domain/intent.catalog.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

/**
 * The intents ledger, on the tenant seam (ADR-0007). Extending `TenantScopedRepository` is
 * half of the append-only guarantee — there is no inherited `remove`/`delete` that skips the
 * tenant filter — and the migration's trigger is the other half. Every read here is confined
 * to the caller's tenant, so an intentId from another tenant's plugin cannot settle this
 * tenant's row.
 */
@Injectable()
export class IntentRepository extends TenantScopedRepository<Intent> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Intent), tenantCtx);
  }

  findById(id: string): Promise<Intent | null> {
    return this.findOneBy({ id });
  }

  /** Appends the decision to the ledger, stamped with the current tenant. */
  record(decision: DeepPartial<Intent>): Promise<Intent> {
    return this.save(decision);
  }

  /** Moves an `approved` intent to `dispatched`. The number of rows moved. */
  markDispatched(id: string): Promise<number> {
    return this.update({ id, status: "approved" }, { status: "dispatched" });
  }

  /**
   * Settles a `dispatched` intent of `serverId` once, as `acked` or `failed`, with the result the
   * plugin reported. A Server File Change settles only as one (`fileChange`), every other intent
   * only as a control action. The number of rows settled: 0 when it was settled already, belongs to
   * another server or does not exist.
   */
  settleDispatched(
    match: { id: string; serverId: string; fileChange: boolean },
    outcome: { status: Extract<IntentStatus, "acked" | "failed">; result: IntentResult },
  ): Promise<number> {
    const fileChangeTypes = In([...SERVER_FILE_INTENT_TYPES]);
    return this.update(
      {
        id: match.id,
        serverId: match.serverId,
        status: "dispatched",
        type: match.fileChange ? fileChangeTypes : Not(fileChangeTypes),
      },
      { status: outcome.status, result: outcome.result, settledAt: new Date() },
    );
  }

  /** Fails every `dispatched` intent of the server, for a link that closed with them unanswered. */
  failDispatchedOnServer(serverId: string): Promise<number> {
    return this.update(
      { serverId, status: "dispatched" },
      { status: "failed", result: { ok: false, error: "server-disconnected" }, settledAt: new Date() },
    );
  }
}
