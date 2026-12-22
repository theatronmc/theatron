import { Injectable, type CanActivate } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TenantContextService, TenantRole } from "engine/modules/tenancy";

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
