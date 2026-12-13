import { Controller, ForbiddenException, Get, Query } from "@nestjs/common";
import { Role } from "../IDENTITY_MODULE/database/enums/role.enum.ts";
import { CurrentUser } from "../IDENTITY_MODULE/decorators/current-user.decorator.ts";
import type { JwtPayload } from "../IDENTITY_MODULE/types/auth.types.ts";
import { PageQueryDto } from "../TENANCY_MODULE/dtos/page-query.dto.ts";
import { TenantMembershipService } from "../TENANCY_MODULE/services/tenant-membership.service.ts";

@Controller("api/tenants")
export class MembershipsController {
  constructor(private readonly memberships: TenantMembershipService) {}

  @Get()
  list(@Query() page: PageQueryDto, @CurrentUser() user: JwtPayload) {
    if (user.role === Role.OWNER) throw new ForbiddenException("Workspace directory unavailable.");
    return this.memberships.listForUser(user.sub, page.limit ?? 20, page.offset ?? 0, page.search);
  }
}
