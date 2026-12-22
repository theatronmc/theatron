import { Injectable, type CanActivate } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantRole } from "../../TENANCY_MODULE/database/enums/tenant-role.enum.ts";

@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly ctx: TenantContextService,
  ) {}

  canActivate(): boolean {
    const operator = this.config.get<string>("community.operatorId");
    return !!operator && this.ctx.getUserId() === operator && this.ctx.getTenantRole() === TenantRole.OWNER;
  }
}
