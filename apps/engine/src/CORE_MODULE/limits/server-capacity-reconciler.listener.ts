import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2, OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import {
  WORKSPACE_POLICY_CHANGED,
  type WorkspacePolicyChanged,
} from "../../TENANCY_MODULE/limits/tenant-limits.port.ts";
import { ServerRepository } from "../database/repositories/server.repository.ts";
import { SERVER_DEACTIVATED, type ServerDeactivatedEvent } from "../events/server.events.ts";

/**
 * Reconciles a tenant's SERVERS to its new `servers.max` (ADR-0116 §5). On a downgrade it keeps
 * the most-recently-online servers active and deactivates the rest — nothing is deleted, so the
 * tenant sees all its servers and just re-activates the one it wants. On an upgrade nothing
 * exceeds the new cap and this is a no-op. A listener has no ambient frame, so it opens its own
 * `runAs(tenantId)` before touching the scoped `ServerRepository`.
 */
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
        // Drop each deactivated server's live link — the gateway closes the socket so an
        // over-cap server stops serving immediately, not at its next disconnect.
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
