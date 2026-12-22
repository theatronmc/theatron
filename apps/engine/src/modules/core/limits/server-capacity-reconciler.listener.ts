import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2, OnEvent } from "@nestjs/event-emitter";
import { TenantContextService, WORKSPACE_POLICY_CHANGED, type WorkspacePolicyChanged } from "engine/modules/tenancy";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import { SERVER_DEACTIVATED, type ServerDeactivatedEvent } from "engine/modules/core/events/server.events.ts";

@Injectable()
export class ServerCapacityReconciler {
  private readonly logger = new Logger(ServerCapacityReconciler.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly servers: ServerRepository,
    private readonly events: EventEmitter2,
  ) {}

  @OnEvent(WORKSPACE_POLICY_CHANGED, { suppressErrors: false })
  async onPolicyChanged(event: WorkspacePolicyChanged): Promise<void> {
    const max = event.values["servers.max"];
    if (max === null) return;
    await this.ctx.runAs(event.tenantId, undefined, async () => {
      const active = await this.servers.findActiveOrderedByLastSeen();
      const excess = active.slice(max);
      if (excess.length > 0) {
        await this.servers.deactivateByIds(excess.map((server) => server.id));
        for (const server of excess) {
          this.events.emit(SERVER_DEACTIVATED, {
            tenantId: event.tenantId,
            serverId: server.id,
          } satisfies ServerDeactivatedEvent);
        }
        this.logger.log(
          `Tenant ${event.tenantId}: deactivated ${excess.length} ` +
            `server(s) over the active cap of ${max} (rows kept).`,
        );
      }
    });
  }
}
