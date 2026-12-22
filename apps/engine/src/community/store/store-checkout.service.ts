import { ConflictException, Inject, Injectable, Optional } from "@nestjs/common";
import type { CheckoutSessionRequest, CheckoutSessionResponse, Order } from "@apeyron-engineering/store-contract";
import { StoreClient } from "engine/modules/store";
import { StoreLinkService } from "./store-link.service.ts";

function notLinked() {
  return new ConflictException({
    code: "STORE_NOT_LINKED",
    message: "Connect this workspace to its store before buying.",
  });
}

@Injectable()
export class StoreCheckoutService {
  constructor(
    private readonly links: StoreLinkService,
    @Optional() @Inject(StoreClient) private readonly store: StoreClient | null,
  ) {}

  async open(tenantId: string, request: CheckoutSessionRequest): Promise<CheckoutSessionResponse> {
    const { store, token } = await this.linked(tenantId);
    const { sessionId, checkoutUrl, expiresAt } = await store.openCheckout(token, request);
    return { sessionId, checkoutUrl, expiresAt };
  }

  async order(tenantId: string, sessionId: string): Promise<Order> {
    const { store, token } = await this.linked(tenantId);
    return store.order(token, sessionId);
  }

  private async linked(tenantId: string): Promise<{ store: StoreClient; token: string }> {
    if (!this.store)
      throw new ConflictException({ code: "STORE_OFF", message: "This engine has no store to buy from." });
    const token = await this.links.credential(tenantId);
    if (!token) throw notLinked();
    return { store: this.store, token };
  }
}
