import { Injectable } from "@nestjs/common";
import { DataSource, In, Not, type DeepPartial } from "typeorm";
import { Intent, type IntentResult, type IntentStatus } from "engine/modules/intent/database/entities/intent.entity.ts";
import { SERVER_FILE_INTENT_TYPES } from "engine/modules/intent/domain/intent.catalog.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

@Injectable()
export class IntentRepository extends TenantScopedRepository<Intent> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Intent), tenantCtx);
  }

  findById(id: string): Promise<Intent | null> {
    return this.findOneBy({ id });
  }

  record(decision: DeepPartial<Intent>): Promise<Intent> {
    return this.save(decision);
  }

  markDispatched(id: string): Promise<number> {
    return this.update({ id, status: "approved" }, { status: "dispatched" });
  }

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

  failDispatchedOnServer(serverId: string): Promise<number> {
    return this.update(
      { serverId, status: "dispatched" },
      { status: "failed", result: { ok: false, error: "server-disconnected" }, settledAt: new Date() },
    );
  }
}
