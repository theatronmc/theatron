import { type CanActivate, ForbiddenException, Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";

@Injectable()
export class TenantSupportWriteGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    if (this.ctx.isSupport()) {
      throw new ForbiddenException("This action is unavailable in Tenant Support Mode.");
    }
    return true;
  }
}
