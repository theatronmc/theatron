import {
  type CanActivate,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { TenantContextService } from "../context/tenant-context.service.ts";

/** Denies person-bound, financial, or legal writes while support authority is active. */
@Injectable()
export class TenantSupportWriteGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    if (this.ctx.isSupport()) {
      throw new ForbiddenException(
        "This action is unavailable in Tenant Support Mode.",
      );
    }
    return true;
  }
}
