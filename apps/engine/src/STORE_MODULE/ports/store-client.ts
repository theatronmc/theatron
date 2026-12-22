import { HttpException, HttpStatus } from "@nestjs/common";
import type {
  EntitlementList,
  StoreKeys,
  CheckoutSessionRequest,
  CheckoutSessionResponse,
  Order,
  StoreErrorCode,
  InstanceLinkExchangeRequest,
  InstanceLinkExchangeResponse,
  InstanceLinkStartRequest,
  InstanceLinkStartResponse,
  InstanceLinkStatus,
} from "@apeyron-engineering/store-contract";

/** The store's refusals a link can meet, passed to Studio by code. */
export const LINK_REFUSALS = [
  "CREDENTIAL_INVALID",
  "INSTANCE_NOT_LINKED",
  "INSTANCE_UNVERIFIED",
  "LINK_EXPIRED",
  "LINK_REVOKED",
  "LINK_PENDING",
  "LINK_ALREADY_EXCHANGED",
  "VERIFIER_MISMATCH",
  "LINK_CODE_MISMATCH",
] as const satisfies readonly StoreErrorCode[];
export type LinkRefusal = (typeof LINK_REFUSALS)[number];

/** The store refused a link step with one of its own codes. */
export class StoreLinkRefusal extends HttpException {
  constructor(readonly code: LinkRefusal) {
    super({ code, message: "The store refused this link." }, HttpStatus.CONFLICT);
  }
}

/**
 * The store's refusals of a checkout or of a session's order, passed to Studio by code with the
 * status that fits: a product it no longer sells, a request it cannot sell, a session past its
 * window, or a session that is not this instance's.
 */
export const CHECKOUT_REFUSALS = {
  PRODUCT_NOT_FOUND: HttpStatus.NOT_FOUND,
  PRODUCT_NOT_SELLABLE: HttpStatus.UNPROCESSABLE_ENTITY,
  PRODUCT_ALREADY_OWNED: HttpStatus.CONFLICT,
  CHECKOUT_INVALID: HttpStatus.BAD_REQUEST,
  CHECKOUT_EXPIRED: HttpStatus.GONE,
  ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
} as const satisfies Partial<Record<StoreErrorCode, HttpStatus>>;
export type CheckoutRefusal = keyof typeof CHECKOUT_REFUSALS;

/** The store refused a checkout step with one of its own codes. */
export class StoreCheckoutRefusal extends HttpException {
  constructor(readonly code: CheckoutRefusal) {
    super({ code, message: "The store refused this checkout." }, CHECKOUT_REFUSALS[code]);
  }
}

/**
 * The store's refusals of a delivery, by code: an entitlement that is not this workspace's, one
 * whose purchase was refunded or withdrawn from, and a version or file it does not serve.
 */
export const DELIVERY_REFUSALS = {
  ENTITLEMENT_NOT_FOUND: HttpStatus.NOT_FOUND,
  ENTITLEMENT_REFUNDED: HttpStatus.GONE,
  MANIFEST_NOT_FOUND: HttpStatus.NOT_FOUND,
} as const satisfies Partial<Record<StoreErrorCode, HttpStatus>>;
export type DeliveryRefusal = keyof typeof DELIVERY_REFUSALS;

/** The store refused a delivery step with one of its own codes. */
export class StoreDeliveryRefusal extends HttpException {
  constructor(readonly code: DeliveryRefusal) {
    super({ code, message: "The store refused this delivery." }, DELIVERY_REFUSALS[code]);
  }
}

/**
 * How an engine speaks to a store it does not run, at the store's address: the store contract's
 * link, and, with the credential the link gave, its checkout and its delivery. One client for both, since both are
 * the same store and the second needs what the first made.
 */
export abstract class StoreClient {
  /** The store's address, which its approval and checkout pages must share the protocol of. */
  abstract readonly origin: string;
  abstract start(request: InstanceLinkStartRequest): Promise<InstanceLinkStartResponse>;
  abstract status(linkId: string): Promise<InstanceLinkStatus>;
  abstract exchange(request: InstanceLinkExchangeRequest): Promise<InstanceLinkExchangeResponse>;
  /** Revokes the credential at the store; resolves when the store no longer accepts it. */
  abstract revoke(linkId: string, instanceToken: string): Promise<void>;
  /** Opens a checkout session with the credential; its page is the store's own. */
  abstract openCheckout(instanceToken: string, request: CheckoutSessionRequest): Promise<CheckoutSessionResponse>;
  /** A session's order, read with the credential that opened it. */
  abstract order(instanceToken: string, sessionId: string): Promise<Order>;
  /** The keys the store signs manifests with; public. */
  abstract keys(): Promise<StoreKeys>;
  /** What the credential's workspace owns. */
  abstract entitlements(instanceToken: string): Promise<EntitlementList>;
  /**
   * The signed manifest of `version` of an entitlement's product, as the store sent it: the caller
   * parses and verifies it, so a manifest that fails is a recorded reason, not a read failure.
   */
  abstract manifest(instanceToken: string, entitlementId: string, version: number): Promise<unknown>;
  /**
   * One file at the manifest's `url` (a path on the store), with the credential: its bytes, never
   * more than `maxBytes` read. A longer body is refused as soon as it passes the limit.
   */
  abstract file(instanceToken: string, url: string, maxBytes: number): Promise<Uint8Array>;
}
