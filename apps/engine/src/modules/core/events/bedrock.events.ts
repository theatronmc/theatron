import type { BedrockPromotionRule } from "@apeyron-engineering/shared-types";

/**
 * Facts about Bedrock Support (ADR-0147, Sprint 194), emitted by CORE. The consumers — the plan
 * recompute and the targeted push (194.3) — live in GATEWAY, which may import CORE, never the
 * reverse; the same producer-defines-the-event direction as `server.events.ts`. Payloads are
 * self-sufficient: a listener never re-reads the row to learn what changed.
 */

/** One server's Bedrock Support setting changed value (`PATCH api/tenants/servers/:id`). */
export const BEDROCK_SUPPORT_CHANGED = "bedrock.support.changed";

export interface BedrockSupportChangedEvent {
  tenantId: string;
  serverId: string;
  bedrockSupport: boolean;
}

/** A Set became the certified one on its lane; the previous certified Set is now superseded. */
export const BEDROCK_PROVIDER_SET_CERTIFIED = "bedrock.provider_set.certified";

export interface BedrockProviderSetCertifiedEvent {
  lane: string;
  setId: string;
  seq: number;
  rule: BedrockPromotionRule;
  /** The Set it replaced, if the lane had one. */
  supersededSetId: string | null;
}

/**
 * A Set was blocked — by automatic rollback or by the platform owner. When it was the certified
 * one, the previous Set is certified again and `bedrock.provider_set.certified` follows for it.
 */
export const BEDROCK_PROVIDER_SET_BLOCKED = "bedrock.provider_set.blocked";

export interface BedrockProviderSetBlockedEvent {
  lane: string;
  setId: string;
  reason: string;
  recertifiedSetId: string | null;
}

/**
 * The platform owner pinned or unpinned a lane: the Set it serves may have changed without any
 * certification (a pin certifies nothing, ADR-0147 §5).
 */
export const BEDROCK_LANE_PIN_CHANGED = "bedrock.lane.pin_changed";

export interface BedrockLanePinChangedEvent {
  lane: string;
  /** The pinned Set, or `null` after an unpin. */
  pinnedSetId: string | null;
}
