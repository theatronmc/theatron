import { BadRequestException, ForbiddenException, Injectable, type NestMiddleware, Optional } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { TenantAuthority, TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantMembershipService } from "engine/modules/tenancy/services/tenant-membership.service.ts";
import { SupportAccess } from "engine/modules/tenancy/ports/support-access.ts";
import { isMalformedTenantId, parseTenantId } from "engine/modules/tenancy/utils/tenant-id.util.ts";
import type { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import { Role } from "engine/modules/identity";
import { TenantRole as TenantRoleValue } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

/**
 * Resolve the tenant after PrincipalMiddleware authenticates the request.
 * For members, X-Tenant-Id can only select an active membership. Read it on
 * every request so revocation takes effect immediately. Platform operators
 * may select a tenant explicitly or work across tenants without a selector.
 */
@Injectable()
export class TenantMiddleware implements NestMiddleware {
  constructor(
    private readonly ctx: TenantContextService,
    private readonly memberships: TenantMembershipService,
    @Optional() private readonly support?: SupportAccess,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const principal = req.principal;
      const raw = req.headers["x-tenant-id"];
      const rawSupport = req.headers["x-tenant-support-id"];
      if (isMalformedTenantId(raw)) {
        throw new BadRequestException("X-Tenant-Id must be a uuid");
      }
      const requested = parseTenantId(raw);

      let tenantId: string | null = null;
      let tenantRole: TenantRole | undefined;
      let authority = TenantAuthority.MEMBERSHIP;
      const platformOwner = principal?.role === Role.OWNER;

      if (rawSupport !== undefined && principal && !platformOwner) {
        throw new ForbiddenException("Tenant Support Mode requires platform OWNER authority.");
      }
      if (platformOwner && isMalformedTenantId(rawSupport)) {
        throw new BadRequestException("X-Tenant-Support-Id must be a uuid");
      }
      const requestedSupport = platformOwner ? parseTenantId(rawSupport) : null;

      if (principal && requestedSupport) {
        if (!this.support) throw new ForbiddenException("Tenant Support Mode is unavailable.");
        await this.support.assertActive(requestedSupport);
        tenantId = requestedSupport;
        tenantRole = TenantRoleValue.OWNER;
        authority = TenantAuthority.SUPPORT;
      } else if (principal && platformOwner) {
        // Platform operator: the header is an explicit impersonation choice. No header =
        // platform-wide frame (scoped repositories skip the tenant filter).
        tenantId = requested;
        authority = TenantAuthority.PLATFORM;
      } else if (principal) {
        const resolved = await this.memberships.resolveForRequest(principal.userId, requested);
        tenantId = resolved.tenantId;
        tenantRole = resolved.role;
      }

      this.ctx.run(
        {
          tenantId,
          userId: principal?.userId,
          role: principal?.role,
          tenantRole,
          authority,
        },
        () => next(),
      );
    } catch (err) {
      // Hand the rejection to the framework explicitly. Throwing out of an ASYNC
      // middleware is not reliably routed to the exception layer (it depends on the
      // adapter's promise handling), and a 403 that escapes as an unhandled rejection
      // becomes a 500.
      next(err);
    }
  }
}
