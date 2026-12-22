import { BadRequestException, ForbiddenException, Injectable, type NestMiddleware, Optional } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { TenantAuthority, TenantContextService } from "engine/modules/tenancy/context/tenant-context.service.ts";
import { TenantMembershipService } from "engine/modules/tenancy/services/tenant-membership.service.ts";
import { SupportAccess } from "engine/modules/tenancy/ports/support-access.ts";
import { isMalformedTenantId, parseTenantId } from "engine/modules/tenancy/utils/tenant-id.util.ts";
import type { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";
import { Role } from "engine/modules/identity";
import { TenantRole as TenantRoleValue } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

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
      // Throwing out of async middleware is not reliably routed to the exception layer; a 403 would become a 500.
      next(err);
    }
  }
}
