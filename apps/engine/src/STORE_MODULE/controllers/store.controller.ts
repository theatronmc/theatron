import { Controller, Get, NotFoundException, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { OwnedProduct, ProductKind, StoreProductPage, StoreStatus } from "@apeyron-engineering/store-contract";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreShelfDto } from "../dtos/store-shelf.dto.ts";
import { StoreSource, type StoreScope } from "../ports/store-source.ts";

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
    return this.source.products(this.scope(), query);
  }

  @Get("kinds")
  @ApiOperation({ summary: "The kinds on sale now" })
  kinds(): Promise<ProductKind[]> {
    return this.source.kinds(this.scope());
  }

  @Get("owned")
  @ApiOperation({ summary: "The store content the workspace holds" })
  owned(): Promise<OwnedProduct[]> {
    return this.source.owned(this.scope());
  }

  private scope(): StoreScope {
    if (!this.source.name) throw new NotFoundException({ code: "STORE_OFF", message: "This engine has no store" });
    return { workspaceId: this.ctx.requireTenantId(), userId: this.ctx.getUserId()! };
  }
}
