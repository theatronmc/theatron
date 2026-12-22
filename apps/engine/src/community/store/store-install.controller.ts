import { BadRequestException, Body, Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { StoreInstallResult, StoreLibrary } from "@apeyron-engineering/store-contract";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreInstallService } from "./store-install.service.ts";

/**
 * What the workspace bought from its store, and installing it. Any member reads what is owned and
 * installed; only an administrator installs, as only an administrator buys. Studio asks after a
 * purchase returns paid, and on demand.
 */
@ApiTags("Store")
@Controller("api/tenants/store/installs")
@UseGuards(TenantGuard)
export class StoreInstallController {
  constructor(
    private readonly installs: StoreInstallService,
    private readonly ctx: TenantContextService,
  ) {}

  @Get()
  @ApiOperation({ summary: "What the workspace owns from its store, and what of it is installed" })
  library(): Promise<StoreLibrary> {
    return this.installs.library(this.ctx.requireTenantId());
  }

  @Post()
  @HttpCode(200)
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Install everything the workspace owns and has not installed, verified first" })
  async sync(@Body() body: unknown): Promise<StoreInstallResult> {
    if (body !== undefined && (typeof body !== "object" || body === null || Object.keys(body).length)) {
      throw new BadRequestException({ code: "STORE_INSTALL_NO_INPUT", message: "This request takes no fields." });
    }
    const tenantId = this.ctx.requireTenantId();
    const outcomes = await this.installs.sync(tenantId);
    return { outcomes, library: await this.installs.library(tenantId) };
  }
}
