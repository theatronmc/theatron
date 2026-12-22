import type { z } from "zod";
import {
  STORE_CONTRACT_HEADER,
  STORE_CONTRACT_VERSION,
  type CheckoutSessionRequest,
  type CheckoutSessionResponse,
  type InstanceLinkExchangeRequest,
  type InstanceLinkExchangeResponse,
  type InstanceLinkStartRequest,
  type InstanceLinkStartResponse,
  type InstanceLinkStatus,
  type Order,
  type EntitlementList,
  type StoreKeys,
} from "@apeyron-engineering/store-contract";
import {
  CHECKOUT_SESSION_PATH,
  ENTITLEMENTS_PATH,
  entitlementListSchema,
  entitlementManifestPath,
  STORE_KEYS_PATH,
  storeKeysSchema,
  checkoutSessionResponseSchema,
  INSTANCE_LINK_EXCHANGE_PATH,
  INSTANCE_LINK_PATH,
  INSTANCE_LINK_REVOKE_PATH,
  instanceLinkExchangeResponseSchema,
  instanceLinkStartResponseSchema,
  instanceLinkStatusSchema,
  orderSchema,
  storeErrorSchema,
} from "@apeyron-engineering/store-contract/schemas";
import {
  CHECKOUT_REFUSALS,
  DELIVERY_REFUSALS,
  LINK_REFUSALS,
  StoreCheckoutRefusal,
  StoreDeliveryRefusal,
  type DeliveryRefusal,
  StoreClient,
  StoreLinkRefusal,
  type CheckoutRefusal,
  type LinkRefusal,
} from "./ports/store-client.ts";
import { isStoreUrlPath } from "@apeyron-engineering/store-contract/verify";
import { boundedText, StoreReadFailure, TIMEOUT_MS } from "./http-store-source.ts";

/** How long one file of a delivery may take to download. */
const FILE_TIMEOUT_MS = 60_000;

/**
 * The store contract's link, checkout and delivery, over HTTP. Each step is one call with the contract header, eight
 * seconds and no redirect; nothing is retried. The store's own refusals come back as
 * `StoreLinkRefusal`, everything else as the shelf's failures.
 */
export class HttpStoreClient extends StoreClient {
  readonly origin: string;
  private readonly name: string;

  constructor(
    origin: string,
    private readonly options: { timeoutMs?: number; fileTimeoutMs?: number } = {},
  ) {
    super();
    const url = new URL(origin);
    this.origin = url.origin;
    this.name = url.host;
  }

  async start(request: InstanceLinkStartRequest): Promise<InstanceLinkStartResponse> {
    const started = await this.call(INSTANCE_LINK_PATH, { body: request }, instanceLinkStartResponseSchema);
    this.storePage(started.approveUrl);
    return started;
  }

  status(linkId: string): Promise<InstanceLinkStatus> {
    return this.call(`${INSTANCE_LINK_PATH}/${encodeURIComponent(linkId)}`, {}, instanceLinkStatusSchema);
  }

  exchange(request: InstanceLinkExchangeRequest): Promise<InstanceLinkExchangeResponse> {
    return this.call(INSTANCE_LINK_EXCHANGE_PATH, { body: request }, instanceLinkExchangeResponseSchema);
  }

  async revoke(linkId: string, instanceToken: string): Promise<void> {
    await this.call(INSTANCE_LINK_REVOKE_PATH, { body: { linkId }, token: instanceToken }, null);
  }

  async openCheckout(instanceToken: string, request: CheckoutSessionRequest): Promise<CheckoutSessionResponse> {
    const opened = await this.call(
      CHECKOUT_SESSION_PATH,
      { body: request, token: instanceToken },
      checkoutSessionResponseSchema,
    );
    this.storePage(opened.checkoutUrl);
    return opened;
  }

  order(instanceToken: string, sessionId: string): Promise<Order> {
    return this.call(
      `${CHECKOUT_SESSION_PATH}/${encodeURIComponent(sessionId)}`,
      { token: instanceToken },
      orderSchema,
    );
  }

  keys(): Promise<StoreKeys> {
    return this.call(STORE_KEYS_PATH, {}, storeKeysSchema);
  }

  entitlements(instanceToken: string): Promise<EntitlementList> {
    return this.call(ENTITLEMENTS_PATH, { token: instanceToken }, entitlementListSchema);
  }

  manifest(instanceToken: string, entitlementId: string, version: number): Promise<unknown> {
    return this.call(entitlementManifestPath(entitlementId, version), { token: instanceToken }, "raw");
  }

  async file(instanceToken: string, url: string, maxBytes: number): Promise<Uint8Array> {
    // A manifest's address is a path on the store: the credential never goes to another host.
    if (!isStoreUrlPath(url)) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
    let response: Response;
    try {
      response = await fetch(new URL(url, this.origin), {
        headers: { [STORE_CONTRACT_HEADER]: String(STORE_CONTRACT_VERSION), authorization: `Bearer ${instanceToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(this.options.fileTimeoutMs ?? FILE_TIMEOUT_MS),
      });
    } catch {
      throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
    }
    if (!response.ok || !response.body) return this.refused(response, await boundedText(response, this.name));
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new FileTooLarge();
        }
        parts.push(value);
      }
    } catch (error) {
      if (error instanceof FileTooLarge) throw error;
      throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
    }
    return Buffer.concat(parts);
  }

  /**
   * A page of the store's that a browser is sent to (approval, checkout): never another scheme than
   * the store's, never plain HTTP for a store on HTTPS, never with credentials in it.
   */
  private storePage(address: string) {
    const page = new URL(address);
    const secure = page.protocol === "https:" || (page.protocol === "http:" && this.origin.startsWith("http:"));
    if (!secure || page.username || page.password) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
  }

  private async call<S extends z.ZodType>(
    path: string,
    { body, token }: { body?: unknown; token?: string },
    schema: S | null | "raw",
  ): Promise<z.output<S>> {
    let response: Response;
    try {
      response = await fetch(new URL(path, this.origin), {
        method: body === undefined ? "GET" : "POST",
        headers: {
          accept: "application/json",
          [STORE_CONTRACT_HEADER]: String(STORE_CONTRACT_VERSION),
          ...(body !== undefined && { "content-type": "application/json" }),
          ...(token && { authorization: `Bearer ${token}` }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
    }
    const text = await boundedText(response, this.name);
    let parsedBody: unknown;
    try {
      parsedBody = text ? JSON.parse(text) : undefined;
    } catch {
      parsedBody = undefined;
    }
    if (response.ok) {
      if (!schema) return undefined as z.output<S>;
      if (schema === "raw") return parsedBody as z.output<S>;
      const parsed = schema.safeParse(parsedBody);
      if (!parsed.success) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
      return parsed.data;
    }
    return this.refused(response, text);
  }

  /** A store's refusal, by its code: the link's, the checkout's and the delivery's own, else a read failure. */
  private refused(response: Response, text: string): never {
    let parsedBody: unknown;
    try {
      parsedBody = text ? JSON.parse(text) : undefined;
    } catch {
      parsedBody = undefined;
    }
    const refusal = storeErrorSchema.safeParse(parsedBody);
    const code = refusal.success ? refusal.data.error.code : undefined;
    if (code && (LINK_REFUSALS as readonly string[]).includes(code)) throw new StoreLinkRefusal(code as LinkRefusal);
    if (code && Object.hasOwn(CHECKOUT_REFUSALS, code)) throw new StoreCheckoutRefusal(code as CheckoutRefusal);
    if (code && Object.hasOwn(DELIVERY_REFUSALS, code)) throw new StoreDeliveryRefusal(code as DeliveryRefusal);
    if (code === "CONTRACT_VERSION_UNSUPPORTED") throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
    if (response.status === 429 || code === "RATE_LIMITED") {
      throw new StoreReadFailure(
        "RATE_LIMITED",
        this.name,
        refusal.success ? refusal.data.error.retryAfterSeconds : undefined,
      );
    }
    if (response.status === 400) throw new StoreReadFailure("STORE_REQUEST_INVALID", this.name);
    throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
  }
}

/** A file longer than the manifest said, or than the engine accepts: stopped as soon as it passed the limit. */
export class FileTooLarge extends Error {
  constructor() {
    super("The file is larger than allowed");
  }
}
