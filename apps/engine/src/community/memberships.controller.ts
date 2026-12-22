import { Controller, ForbiddenException, Get, Query } from "@nestjs/common";
import { CurrentUser, type JwtPayload, Role } from "engine/modules/identity";
import { PageQueryDto, TenantMembershipService } from "engine/modules/tenancy";

@Controller("api/tenants")
export class MembershipsController {
  constructor(private readonly memberships: TenantMembershipService) {}

  @Get()
  list(@Query() page: PageQueryDto, @CurrentUser() user: JwtPayload) {
    if (user.role === Role.OWNER) throw new ForbiddenException("Workspace directory unavailable.");
    return this.memberships.listForUser(user.sub, page.limit ?? 20, page.offset ?? 0, page.search);
  }
}
