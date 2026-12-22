import { Global, type MiddlewareConsumer, Module, type NestModule, RequestMethod } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Tenant } from "./database/entities/tenant.entity.ts";
import { TenantMembership } from "./database/entities/tenant-membership.entity.ts";
import { TenantRepository } from "./database/repositories/tenant.repository.ts";
import { TenantMembershipRepository } from "./database/repositories/tenant-membership.repository.ts";
import { IdentityModule, PrincipalMiddleware, SupportMode } from "engine/modules/identity";
import { TenantContextService } from "./context/tenant-context.service.ts";
import { TenantService } from "./services/tenant.service.ts";
import { TenantMembershipService } from "./services/tenant-membership.service.ts";
import { MembershipCapacityReconciler } from "./limits/membership-capacity-reconciler.listener.ts";
import { TenantGuard } from "./guards/tenant.guard.ts";
import { TenantAdminGuard } from "./guards/tenant-admin.guard.ts";
import { WorkspacePolicyController } from "./controllers/workspace-policy.controller.ts";
import { TenantController } from "./controllers/tenant.controller.ts";
import { TenantMiddleware } from "./middleware/tenant.middleware.ts";
import { TenantMemberships } from "./ports/tenant-memberships.ts";
import { TenantProvisioner } from "./ports/tenant-provisioner.ts";
import { TenantSupportWriteGuard } from "./guards/tenant-support-write.guard.ts";

/**
 * Multi-tenant support. @Global so `TenantContextService` — the single source of the
 * current scope — is injectable anywhere without re-importing this module.
 *
 * Principal and tenant resolution share one chain so module ordering cannot invert them.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Tenant, TenantMembership]), IdentityModule],
  controllers: [TenantController, WorkspacePolicyController],
  providers: [
    TenantContextService,
    { provide: SupportMode, useExisting: TenantContextService },
    TenantRepository,
    TenantMembershipRepository,
    { provide: TenantProvisioner, useExisting: TenantRepository },
    { provide: TenantMemberships, useExisting: TenantMembershipRepository },
    TenantService,
    TenantMembershipService,
    TenantGuard,
    TenantAdminGuard,
    TenantSupportWriteGuard,
    MembershipCapacityReconciler,
  ],
  exports: [
    TenantContextService,
    SupportMode,
    TenantProvisioner,
    TenantMemberships,
    TenantMembershipService,
    TenantGuard,
    // Moved here from CORE so AUTHORING can gate its writes with the SAME guard rather than
    // a second copy — AUTHORING may not import CORE, by design. @Global, so any module's
    // `@UseGuards(TenantAdminGuard)` resolves it.
    TenantAdminGuard,
    TenantSupportWriteGuard,
    TenantService,
  ],
})
export class TenancyModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // `forRoutes("*")` is the deprecated wildcard under Express 5 (path-to-regexp 8),
    // where a bare "*" is no longer a valid path. Named splat + explicit method instead.
    consumer.apply(PrincipalMiddleware, TenantMiddleware).forRoutes({ path: "*path", method: RequestMethod.ALL });
  }
}
