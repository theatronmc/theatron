import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { PermissionManagementService } from "../services/permission-management.service.ts";
import { SavePermissionDraftDto } from "../dtos/save-permission-draft.dto.ts";
import { PermissionImportDecisionDto } from "../dtos/permission-import-decision.dto.ts";
import { RetirePermissionRoleDto } from "../dtos/retire-permission-role.dto.ts";
import { ResolvePermissionConflictDto } from "../dtos/resolve-permission-conflict.dto.ts";

@Controller("api/tenants/servers/:serverId/permissions")
@UseGuards(TenantGuard, TenantAdminGuard)
export class PermissionManagementController {
  constructor(private readonly permissions: PermissionManagementService) {}

  @Get()
  get(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.get(serverId);
  }

  @Post("enable")
  enable(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.setEnabled(serverId, true);
  }

  @Post("disable")
  disable(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.setEnabled(serverId, false);
  }

  @Put("draft")
  saveDraft(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Body() dto: SavePermissionDraftDto,
  ) {
    return this.permissions.saveDraft(serverId, dto);
  }

  @Post("import-decision")
  decideImport(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Body() dto: PermissionImportDecisionDto,
  ) {
    return this.permissions.decideImport(serverId, dto.decision);
  }

  @Post("import")
  startImport(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.startReconciliation(serverId, "import");
  }

  @Post("refresh")
  refresh(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.startReconciliation(serverId, "refresh");
  }

  @Post("repair")
  repair(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.startReconciliation(serverId, "repair");
  }

  @Get("operations/:operationId")
  operation(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("operationId", ParseUUIDPipe) operationId: string,
  ) {
    return this.permissions.operation(serverId, operationId);
  }

  @Get("players/:minecraftUuid")
  player(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("minecraftUuid", ParseUUIDPipe) minecraftUuid: string,
  ) {
    return this.permissions.player(serverId, minecraftUuid);
  }

  @Get("catalog")
  catalog(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Query("search") search?: string,
    @Query("limit") limit?: string,
    @Query("mode") mode?: string,
  ) {
    return this.permissions.catalog(
      serverId,
      search,
      limit ? Number(limit) : 50,
      mode === "curated" ? "curated" : "search",
    );
  }

  @Get("presets")
  presets(@Param("serverId", ParseUUIDPipe) serverId: string) {
    return this.permissions.presets(serverId);
  }

  @Get("roles/:roleId/retirement-impact")
  retirementImpact(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("roleId") roleId: string,
  ) {
    return this.permissions.retirementImpact(serverId, roleId);
  }

  @Post("roles/:roleId/retire")
  retireRole(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("roleId") roleId: string,
    @Body() dto: RetirePermissionRoleDto,
  ) {
    return this.permissions.retireRole(serverId, roleId, dto);
  }

  @Post("conflicts/:kind/:id/resolve")
  resolveConflict(
    @Param("serverId", ParseUUIDPipe) serverId: string,
    @Param("kind") kind: string,
    @Param("id") id: string,
    @Body() dto: ResolvePermissionConflictDto,
  ) {
    return this.permissions.resolveConflict(serverId, kind, id, dto);
  }
}
