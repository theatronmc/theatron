import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ROLES_KEY } from "../decorators/roles.decorator.ts";
import { Role, ROLE_RANK } from "../database/enums/role.enum.ts";
import type { JwtPayload } from "../types/auth.types.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

/**
 * Allows the request when the authed user's role RANKS AT OR ABOVE the least-privileged
 * role in the `@Roles(...)` list.
 *
 * Flat set membership (`required.includes(role)`) contradicted the documented hierarchy
 * OWNER > ADMIN > MEMBER: `@Roles(Role.ADMIN)` locked out OWNER — including the seeded
 * admin — and the natural fix is to widen every list until role checks mean nothing.
 * Ranking keeps `@Roles(Role.ADMIN)` readable as "admin or better".
 *
 * A role missing from ROLE_RANK ranks 0 and is refused; add your own roles there.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantContext: TenantContextService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    if (this.tenantContext.isSupport()) {
      throw new ForbiddenException(
        "Platform administration is unavailable in Tenant Support Mode.",
      );
    }
    const user = ctx.switchToHttp().getRequest<{ user?: JwtPayload }>().user;
    if (!user) return false;

    const held = ROLE_RANK[user.role as Role] ?? 0;
    if (held === 0) return false;
    const needed = Math.min(
      ...required.map((r) => ROLE_RANK[r] ?? Number.MAX_SAFE_INTEGER),
    );
    return held >= needed;
  }
}
