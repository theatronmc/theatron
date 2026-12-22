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

export class StoreLinkRefusal extends HttpException {
  constructor(readonly code: LinkRefusal) {
    super({ code, message: "The store refused this link." }, HttpStatus.CONFLICT);
  }
}

export const CHECKOUT_REFUSALS = {
  PRODUCT_NOT_FOUND: HttpStatus.NOT_FOUND,
  PRODUCT_NOT_SELLABLE: HttpStatus.UNPROCESSABLE_ENTITY,
  PRODUCT_ALREADY_OWNED: HttpStatus.CONFLICT,
  CHECKOUT_INVALID: HttpStatus.BAD_REQUEST,
  CHECKOUT_EXPIRED: HttpStatus.GONE,
  ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
} as const satisfies Partial<Record<StoreErrorCode, HttpStatus>>;
export type CheckoutRefusal = keyof typeof CHECKOUT_REFUSALS;

export class StoreCheckoutRefusal extends HttpException {
  constructor(readonly code: CheckoutRefusal) {
    super({ code, message: "The store refused this checkout." }, CHECKOUT_REFUSALS[code]);
  }
}

export const DELIVERY_REFUSALS = {
  ENTITLEMENT_NOT_FOUND: HttpStatus.NOT_FOUND,
  ENTITLEMENT_REFUNDED: HttpStatus.GONE,
  MANIFEST_NOT_FOUND: HttpStatus.NOT_FOUND,
} as const satisfies Partial<Record<StoreErrorCode, HttpStatus>>;
export type DeliveryRefusal = keyof typeof DELIVERY_REFUSALS;

export class StoreDeliveryRefusal extends HttpException {
  constructor(readonly code: DeliveryRefusal) {
    super({ code, message: "The store refused this delivery." }, DELIVERY_REFUSALS[code]);
  }
}

export abstract class StoreClient {
  abstract readonly origin: string;
  abstract start(request: InstanceLinkStartRequest): Promise<InstanceLinkStartResponse>;
  abstract status(linkId: string): Promise<InstanceLinkStatus>;
  abstract exchange(request: InstanceLinkExchangeRequest): Promise<InstanceLinkExchangeResponse>;
  abstract revoke(linkId: string, instanceToken: string): Promise<void>;
  abstract openCheckout(instanceToken: string, request: CheckoutSessionRequest): Promise<CheckoutSessionResponse>;
  abstract order(instanceToken: string, sessionId: string): Promise<Order>;
  abstract keys(): Promise<StoreKeys>;
  abstract entitlements(instanceToken: string): Promise<EntitlementList>;
  abstract manifest(instanceToken: string, entitlementId: string, version: number): Promise<unknown>;
  abstract file(instanceToken: string, url: string, maxBytes: number): Promise<Uint8Array>;
}
