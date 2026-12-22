import { HttpException, HttpStatus } from "@nestjs/common";
import type { z } from "zod";
import {
  STORE_CONTRACT_HEADER,
  STORE_CONTRACT_VERSION,
  type ProductKind,
  type StoreProductPage,
  type StoreFailure,
  type StoreShelfQuery,
  storeShelfSearch,
} from "@apeyron-engineering/store-contract";
import { catalogPageSchema, storeErrorSchema, storeKindsSchema } from "@apeyron-engineering/store-contract/schemas";
import type { StoreSource } from "./ports/store-source.ts";

/** How long one call to the store may take before the shelf says the store is unreachable. */
export const TIMEOUT_MS = 8_000;
/** After a failed call, further calls fail at once for this long: a retrying screen never storms the store. */
const COOLDOWN_MS = 5_000;
/** The longest a store's `retryAfterSeconds` pauses a route, whatever it asks. */
const MAX_RETRY_AFTER_MS = 5 * 60_000;
/** The largest body read: a full page of products is far below it. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const FAILURE_STATUS: Record<StoreFailure, number> = {
  STORE_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  STORE_INCOMPATIBLE: HttpStatus.BAD_GATEWAY,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  STORE_REQUEST_INVALID: HttpStatus.BAD_GATEWAY,
};

/** What each failure says about the store `name`; Studio words its own copy from the code. */
const FAILURE_MESSAGE: Record<StoreFailure, (name: string) => string> = {
  STORE_UNAVAILABLE: (name) => `${name} could not be reached.`,
  STORE_INCOMPATIBLE: (name) => `${name} answered something this version of Theatron does not understand.`,
  RATE_LIMITED: (name) => `${name} is limiting how often this engine may ask.`,
  STORE_REQUEST_INVALID: (name) => `${name} refused the request as malformed.`,
};

/** A store read that failed: the one place that builds every failure the engine reports. */
export class StoreReadFailure extends HttpException {
  constructor(
    readonly failure: StoreFailure,
    name: string,
    private readonly retryAfterSeconds?: number,
  ) {
    super(
      {
        code: failure,
        message: FAILURE_MESSAGE[failure](name),
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      },
      FAILURE_STATUS[failure],
    );
  }

  /**
   * How long to answer from this failure without asking again. A store that is down or unreadable
   * earns `cooldownMs`; one that rate limits earns the time it named; a bad request earns none.
   */
  pauseMs(cooldownMs: number): number {
    if (this.failure === "STORE_UNAVAILABLE" || this.failure === "STORE_INCOMPATIBLE") return cooldownMs;
    return this.failure === "RATE_LIMITED" && this.retryAfterSeconds
      ? Math.min(this.retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS)
      : 0;
  }
}

/**
 * The shelf of a remote store, read over HTTP with the store contract. The engine asks only when
 * someone opens the store: nothing runs at start-up or on a timer. Reads carry no account and no
 * workspace, so the store learns nothing about this installation but its address. A call that
 * fails is not retried here; the store being down is an answer Studio shows.
 */
export class HttpStoreSource implements StoreSource {
  readonly name: string;
  private readonly base: URL;
  /** Per route: until when to answer from its last failure. A failure on one route never pauses the other. */
  private readonly paused = new Map<string, { until: number; failure: StoreReadFailure }>();

  constructor(
    origin: string,
    private readonly options: { timeoutMs?: number; cooldownMs?: number; now?: () => number } = {},
  ) {
    this.base = new URL(origin);
    this.name = this.base.host;
  }

  products(_workspaceId: string, query: StoreShelfQuery): Promise<StoreProductPage> {
    // What depends on a workspace's holdings is not asked of a store that knows no workspace.
    return this.read("/v1/store/products", storeShelfSearch({ ...query, hideOwned: undefined }), catalogPageSchema);
  }

  kinds(): Promise<ProductKind[]> {
    return this.read("/v1/store/kinds", "", storeKindsSchema);
  }

  private async read<S extends z.ZodType>(path: string, search: string, schema: S): Promise<z.output<S>> {
    const now = (this.options.now ?? Date.now)();
    const held = this.paused.get(path);
    if (held && now < held.until) throw held.failure;
    try {
      const parsed = schema.safeParse(await this.fetchJson(path + search));
      if (!parsed.success) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
      this.paused.delete(path);
      return parsed.data;
    } catch (error) {
      const failure = error instanceof StoreReadFailure ? error : new StoreReadFailure("STORE_UNAVAILABLE", this.name);
      const pause = failure.pauseMs(this.options.cooldownMs ?? COOLDOWN_MS);
      if (pause > 0) this.paused.set(path, { until: now + pause, failure });
      else this.paused.delete(path);
      throw failure;
    }
  }

  private async fetchJson(pathAndSearch: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(new URL(pathAndSearch, this.base), {
        headers: { accept: "application/json", [STORE_CONTRACT_HEADER]: String(STORE_CONTRACT_VERSION) },
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      throw new StoreReadFailure("STORE_UNAVAILABLE", this.name);
    }
    const text = await boundedText(response, this.name);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (response.ok) {
      if (body === undefined) throw new StoreReadFailure("STORE_INCOMPATIBLE", this.name);
      return body;
    }
    const refusal = storeErrorSchema.safeParse(body);
    const code = refusal.success ? refusal.data.error.code : undefined;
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

/** The body as text, refusing one past `MAX_BODY_BYTES` without holding it. */
export async function boundedText(response: Response, name: string): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  const tooLarge = () => new StoreReadFailure("STORE_INCOMPATIBLE", name);
  if (declared > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof StoreReadFailure) throw error;
    throw new StoreReadFailure("STORE_UNAVAILABLE", name);
  }
  return Buffer.concat(chunks).toString("utf8");
}
