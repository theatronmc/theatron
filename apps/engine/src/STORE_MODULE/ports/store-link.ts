import { HttpException, HttpStatus } from "@nestjs/common";
import type {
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
 * How an engine links a workspace to a store it does not run: the store contract's link, spoken
 * to the store's address.
 */
export abstract class StoreLinkClient {
  /** The store's address, which an approval page must share the protocol of. */
  abstract readonly origin: string;
  abstract start(request: InstanceLinkStartRequest): Promise<InstanceLinkStartResponse>;
  abstract status(linkId: string): Promise<InstanceLinkStatus>;
  abstract exchange(request: InstanceLinkExchangeRequest): Promise<InstanceLinkExchangeResponse>;
  /** Revokes the credential at the store; resolves when the store no longer accepts it. */
  abstract revoke(linkId: string, instanceToken: string): Promise<void>;
}
