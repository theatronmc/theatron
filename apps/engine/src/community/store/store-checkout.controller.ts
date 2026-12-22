import { BadRequestException, Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { CheckoutSessionRequest, CheckoutSessionResponse, Order } from "@apeyron-engineering/store-contract";
import { checkoutSessionIdSchema, checkoutSessionRequestSchema } from "@apeyron-engineering/store-contract/schemas";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { StoreCheckoutService } from "./store-checkout.service.ts";

/** Product references, an optional shelf price and quantities only: an amount or an address is refused. */
function requestOf(body: unknown): CheckoutSessionRequest {
  const parsed = checkoutSessionRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException({
      code: "STORE_CHECKOUT_INVALID",
      message: "Expected products, prices and quantities only.",
    });
  }
  return parsed.data;
}

/**
 * Buying from the workspace's store. Like linking, only an administrator buys: a purchase is paid
 * by the store workspace the link names. Studio gets the store's checkout page and, after it, the
 * session's order; never the credential.
 */
@ApiTags("Store")
@Controller("api/tenants/store/checkout")
@UseGuards(TenantGuard, TenantAdminGuard)
export class StoreCheckoutController {
  constructor(
    private readonly checkouts: StoreCheckoutService,
    private readonly ctx: TenantContextService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Open a checkout at the workspace's store and answer its checkout page" })
  open(@Body() body: unknown): Promise<CheckoutSessionResponse> {
    return this.checkouts.open(this.ctx.requireTenantId(), requestOf(body));
  }

  @Get(":sessionId")
  @ApiOperation({ summary: "A checkout session's order, as the store reports it" })
  order(@Param("sessionId") sessionId: string): Promise<Order> {
    if (!checkoutSessionIdSchema.safeParse(sessionId).success) {
      throw new BadRequestException({ code: "STORE_CHECKOUT_INVALID", message: "Expected a checkout session id." });
    }
    return this.checkouts.order(this.ctx.requireTenantId(), sessionId);
  }
}
