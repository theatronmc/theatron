import { type CanActivate, Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    this.ctx.requireTenantId();
    return true;
  }
}
