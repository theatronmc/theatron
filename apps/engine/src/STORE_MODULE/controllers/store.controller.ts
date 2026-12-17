import { Controller, Get, NotFoundException, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { ProductKind, StoreProductPage, StoreStatus } from "@apeyron-engineering/store-contract";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreShelfDto } from "../dtos/store-shelf.dto.ts";
import { StoreSource } from "../ports/store-source.ts";

/** The store's shelf for any member of the workspace. With no store, every read but `status` is a 404. */
@ApiTags("Store")
@Controller("api/tenants/store")
@UseGuards(TenantGuard)
export class StoreController {
  constructor(
    private readonly source: StoreSource,
    private readonly ctx: TenantContextService,
  ) {}

  @Get("status")
  @ApiOperation({ summary: "Whether this engine has a store" })
  status(): StoreStatus {
    return this.source.name ? { enabled: true, name: this.source.name } : { enabled: false };
  }

  @Get("products")
  @ApiOperation({ summary: "One page of the store's shelf" })
  products(@Query() query: StoreShelfDto): Promise<StoreProductPage> {
    this.requireStore();
    return this.source.products(this.ctx.requireTenantId(), query);
  }

  @Get("kinds")
  @ApiOperation({ summary: "The kinds on sale now" })
  kinds(): Promise<ProductKind[]> {
    this.requireStore();
    return this.source.kinds();
  }

  private requireStore() {
    if (!this.source.name) throw new NotFoundException({ code: "STORE_OFF", message: "This engine has no store" });
  }
}
