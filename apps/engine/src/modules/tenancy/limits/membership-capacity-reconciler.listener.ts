import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantMembershipRepository } from "engine/modules/tenancy/database/repositories/tenant-membership.repository.ts";
import { WORKSPACE_POLICY_CHANGED, type WorkspacePolicyChanged } from "./tenant-limits.port.ts";

/**
 * Reconciles a tenant's COLLABORATORS to its new `collaborators.max` (ADR-0116 §5). On a
 * downgrade it deactivates the excess NON-owner memberships (earliest kept), so those accounts
 * lose access to this tenant but the rows survive and are re-activatable. The owner is never a
 * collaborator, so it is never touched. On an upgrade the cap is higher, so `slice` yields
 * nothing. A listener has no ambient frame, so it opens its own `runAs(tenantId)`.
 */
@Injectable()
export class MembershipCapacityReconciler {
  private readonly logger = new Logger(MembershipCapacityReconciler.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly memberships: TenantMembershipRepository,
  ) {}

  @OnEvent(WORKSPACE_POLICY_CHANGED, { suppressErrors: false })
  async onPolicyChanged(event: WorkspacePolicyChanged): Promise<void> {
    const max = event.values["collaborators.max"];
    if (max === null) return;
    await this.ctx.runAs(event.tenantId, undefined, async () => {
      const nonOwners = await this.memberships.findActiveNonOwners();
      const excess = nonOwners.slice(max);
      if (excess.length > 0) {
        await this.memberships.deactivateByUserIds(excess.map((m) => m.userId));
        this.logger.log(
          `Tenant ${event.tenantId}: deactivated ${excess.length} ` +
            `collaborator membership(s) over the cap of ${max} (rows kept).`,
        );
      }
    });
  }
}
