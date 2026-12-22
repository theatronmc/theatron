import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { StoreInstallResult, StoreLibrary } from "@apeyron-engineering/store-contract";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreInstallService } from "./store-install.service.ts";

/** A product id as the store contract carries one in an address. */
const PRODUCT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Requests that take no fields refuse any. */
function noInput(body: unknown) {
  if (body !== undefined && (typeof body !== "object" || body === null || Object.keys(body).length)) {
    throw new BadRequestException({ code: "STORE_INSTALL_NO_INPUT", message: "This request takes no fields." });
  }
}

/**
 * What the workspace bought from its store, installing it, and updating it. Any member reads what
 * is owned and installed; only an administrator installs or updates, as only an administrator
 * buys. Studio asks after a purchase returns paid, and on demand. Updates are never automatic: an
 * administrator chooses each one.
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
    noInput(body);
    const tenantId = this.ctx.requireTenantId();
    const outcomes = await this.installs.sync(tenantId);
    return { outcomes, library: await this.installs.library(tenantId) };
  }

  @Post(":productId/update")
  @HttpCode(200)
  @UseGuards(TenantAdminGuard)
  @ApiOperation({
    summary:
      "Update one product to the newest version the store offers, verified first; the installed version stays if it fails",
  })
  async update(@Param("productId") productId: string, @Body() body: unknown): Promise<StoreInstallResult> {
    if (!PRODUCT_ID.test(productId))
      throw new BadRequestException({ code: "STORE_PRODUCT_INVALID", message: "This is not a product id." });
    noInput(body);
    const tenantId = this.ctx.requireTenantId();
    const outcomes = await this.installs.update(tenantId, productId);
    return { outcomes, library: await this.installs.library(tenantId) };
  }
}
