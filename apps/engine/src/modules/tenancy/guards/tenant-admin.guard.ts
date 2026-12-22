import { type CanActivate, ForbiddenException, Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantRole, tenantRoleAtLeast } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

/**
 * Who may CHANGE tenant operational state: create or delete servers and write guarded authoring
 * NPCs, publish a scenario version, issue a server link token.
 *
 * The authority is the caller's role INSIDE the tenant (`tenant_memberships.role`), never
 * the platform `Role` on the access token — a self-registered user is a tenant MEMBER and
 * must not be able to reconfigure the organisation's servers. A platform operator passes.
 *
 * Reads stay open to any member of the tenant: seeing the world you play in is not an
 * administrative act. Only mutations carry this guard.
 *
 * ## Why it lives in TENANCY and not in the module that first used it
 *
 * It began in CORE, where the first mutating routes were. It depends on nothing but
 * `TenantContextService` and the `TenantRole` enum — both TENANCY's — so when AUTHORING
 * needed the same gate (and could not import CORE, by design: a Definition may not reach a
 * server), the choice was to duplicate the guard or move it to the module both already
 * depend on. A duplicated authorization guard is how two role checks drift apart, and the
 * one that drifts is the one nobody is looking at.
 */
@Injectable()
export class TenantAdminGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    // Authentication is the global JwtAuthGuard's job; this never sees an anonymous
    // request on a non-@Public route. `requireTenantId` throws when no tenant is resolved.
    this.ctx.requireTenantId();
    if (this.ctx.isPlatform()) return true;
    if (!tenantRoleAtLeast(this.ctx.getTenantRole(), TenantRole.ADMIN)) {
      throw new ForbiddenException("This action requires the ADMIN or OWNER role in this tenant.");
    }
    return true;
  }
}
