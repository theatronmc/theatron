import { type CanActivate, Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";

/**
 * Requires a resolved tenant frame. Put it on every controller whose handlers touch
 * tenant-owned data, so the 403 happens at the edge instead of somewhere down in a
 * service — or not at all.
 *
 * It THROWS (via `requireTenantId`) rather than returning false. Two reasons:
 *  - a returned `false` becomes a generic 403 with no explanation, while the exception
 *    says which of the two failure modes happened (no frame at all = server wiring bug;
 *    frame without a tenant = the caller must select one);
 *  - the old `getTenantId() !== null` disagreed with `requireTenantId()` about the same
 *    value: an empty `X-Tenant-Id: ""` passed the guard (`"" !== null`) and then failed
 *    inside the service. One contract now, evaluated once. (Blank and malformed header
 *    values no longer even reach here — `parseTenantId` normalises them to "absent".)
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly ctx: TenantContextService) {}

  canActivate(): boolean {
    this.ctx.requireTenantId();
    return true;
  }
}
