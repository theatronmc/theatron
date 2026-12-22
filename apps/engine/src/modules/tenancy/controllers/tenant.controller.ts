import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { TenantService } from "engine/modules/tenancy/services/tenant.service.ts";
import { TenantMembershipService } from "engine/modules/tenancy/services/tenant-membership.service.ts";
import { AddMemberDto, UpdateMemberDto } from "engine/modules/tenancy/dtos/add-member.dto.ts";
import { UpdateWorkspaceDto } from "engine/modules/tenancy/dtos/update-workspace.dto.ts";
import { PageQueryDto } from "engine/modules/tenancy/dtos/page-query.dto.ts";
import { TenantGuard } from "engine/modules/tenancy/guards/tenant.guard.ts";
import { TenantAdminGuard } from "engine/modules/tenancy/guards/tenant-admin.guard.ts";
import type { MemberPage } from "engine/modules/tenancy/tenancy.types.ts";
import type { Tenant } from "engine/modules/tenancy/database/entities/tenant.entity.ts";

@Controller("api/tenants")
export class TenantController {
  constructor(
    private readonly tenants: TenantService,
    private readonly memberships: TenantMembershipService,
  ) {}

  @Patch("current")
  @UseGuards(TenantAdminGuard)
  updateCurrent(@Body() dto: UpdateWorkspaceDto): Promise<Tenant> {
    return this.tenants.updateCurrent(dto);
  }

  /**
   * The tenant resolved for THIS request. The frontend uses it to confirm which tenant it
   * is talking to when the user belongs to several.
   */
  @Get("current")
  @UseGuards(TenantGuard)
  current(): Promise<Tenant> {
    return this.tenants.current();
  }

  @Get("current/members")
  @UseGuards(TenantAdminGuard)
  listMembers(@Query() page: PageQueryDto): Promise<MemberPage> {
    return this.memberships.listMembers(page.limit ?? 50, page.offset ?? 0, page.search);
  }

  /**
   * Requires tenant ADMIN or better IN THE CURRENT TENANT (or the platform operator).
   *
   * Takes either an existing `userId` or an `email` + `name` to provision — see
   * `AddMemberDto`.
   */
  @Post("current/members")
  @UseGuards(TenantGuard)
  addMember(@Body() dto: AddMemberDto) {
    return this.memberships.addMember(dto);
  }

  /** Role, active flag, or both. Reactivating a revoked membership is `{ active: true }`. */
  @Patch("current/members/:userId")
  @UseGuards(TenantGuard)
  updateMember(@Param("userId", ParseUUIDPipe) userId: string, @Body() dto: UpdateMemberDto): Promise<void> {
    return this.memberships.updateMember(userId, dto);
  }

  @Delete("current/members/:userId")
  @UseGuards(TenantGuard)
  removeMember(@Param("userId", ParseUUIDPipe) userId: string): Promise<void> {
    return this.memberships.removeMember(userId);
  }
}
