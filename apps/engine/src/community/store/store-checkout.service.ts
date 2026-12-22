import { ConflictException, Inject, Injectable, Optional } from "@nestjs/common";
import type { CheckoutSessionRequest, CheckoutSessionResponse, Order } from "@apeyron-engineering/store-contract";
import { StoreClient } from "../../STORE_MODULE/ports/store-client.ts";
import { StoreLinkService } from "./store-link.service.ts";

function notLinked() {
  return new ConflictException({
    code: "STORE_NOT_LINKED",
    message: "Connect this workspace to its store before buying.",
  });
}

/**
 * Buying from the store a workspace is linked to. The engine opens the checkout session with the
 * workspace's credential and hands Studio only the store's checkout page; the browser never sees
 * the credential, and nothing it sends prices a line: the store prices the session and takes the
 * payment on its own page. A session's order is read the same way, with the same credential, so a
 * workspace reads only the sessions its own link opened.
 */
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
