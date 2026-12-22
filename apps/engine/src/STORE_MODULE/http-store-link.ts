import type { z } from "zod";
import {
  STORE_CONTRACT_HEADER,
  STORE_CONTRACT_VERSION,
  type InstanceLinkExchangeRequest,
  type InstanceLinkExchangeResponse,
  type InstanceLinkStartRequest,
  type InstanceLinkStartResponse,
  type InstanceLinkStatus,
} from "@apeyron-engineering/store-contract";
import {
  INSTANCE_LINK_EXCHANGE_PATH,
  INSTANCE_LINK_PATH,
  INSTANCE_LINK_REVOKE_PATH,
  instanceLinkExchangeResponseSchema,
  instanceLinkStartResponseSchema,
  instanceLinkStatusSchema,
  storeErrorSchema,
} from "@apeyron-engineering/store-contract/schemas";
import { LINK_REFUSALS, StoreLinkClient, StoreLinkRefusal, type LinkRefusal } from "./ports/store-link.ts";
import { boundedText, StoreReadFailure, TIMEOUT_MS } from "./http-store-source.ts";

/**
 * The store contract's link, over HTTP. Each step is one call with the contract header, eight
 * seconds and no redirect; nothing is retried. The store's own refusals come back as
 * `StoreLinkRefusal`, everything else as the shelf's failures.
 */
export class HttpStoreLink extends StoreLinkClient {
  readonly origin: string;
  private readonly name: string;

  constructor(origin: string, private readonly options: { timeoutMs?: number } = {}) {
    super();
    const url = new URL(origin);
    this.origin = url.origin;
    this.name = url.host;
  }

  async start(request: InstanceLinkStartRequest): Promise<InstanceLinkStartResponse> {
    const started = await this.call(INSTANCE_LINK_PATH, { body: request }, instanceLinkStartResponseSchema);
    // The approval page is the store's own: a browser is sent there, so never to another scheme.
    const approve = new URL(started.approveUrl);
    const secure = approve.protocol === "https:" || (approve.protocol === "http:" && this.origin.startsWith("http:"));
    if (!secure || approve.username || approve.password) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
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

  private async call<S extends z.ZodType>(
    path: string,
    { body, token }: { body?: unknown; token?: string },
    schema: S | null,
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
      const parsed = schema.safeParse(parsedBody);
      if (!parsed.success) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
      return parsed.data;
    }
    const refusal = storeErrorSchema.safeParse(parsedBody);
    const code = refusal.success ? refusal.data.error.code : undefined;
    if (code && (LINK_REFUSALS as readonly string[]).includes(code)) throw new StoreLinkRefusal(code as LinkRefusal);
    if (code === "CONTRACT_VERSION_UNSUPPORTED") throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
    if (response.status === 429 || code === "RATE_LIMITED") {
      throw new StoreReadFailure("RATE_LIMITED", this.name, refusal.success ? refusal.data.error.retryAfterSeconds : undefined);
    }
    if (response.status === 400) throw new StoreReadFailure("STORE_REQUEST_INVALID", this.name);
    throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
  }
}
