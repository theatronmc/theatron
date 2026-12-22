import { type CanActivate, ForbiddenException, Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantRole, tenantRoleAtLeast } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

@Injectable()
export class TenantAdminGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    this.ctx.requireTenantId();
    if (this.ctx.isPlatform()) return true;
    if (!tenantRoleAtLeast(this.ctx.getTenantRole(), TenantRole.ADMIN)) {
      throw new ForbiddenException("This action requires the ADMIN or OWNER role in this tenant.");
    }
    return true;
  }
}
