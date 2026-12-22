import type { BedrockPromotionRule } from "@apeyron-engineering/shared-types";

export const BEDROCK_SUPPORT_CHANGED = "bedrock.support.changed";

export interface BedrockSupportChangedEvent {
  tenantId: string;
  serverId: string;
  bedrockSupport: boolean;
}

export const BEDROCK_PROVIDER_SET_CERTIFIED = "bedrock.provider_set.certified";

export interface BedrockProviderSetCertifiedEvent {
  lane: string;
  setId: string;
  seq: number;
  rule: BedrockPromotionRule;
  supersededSetId: string | null;
}

export const BEDROCK_PROVIDER_SET_BLOCKED = "bedrock.provider_set.blocked";

export interface BedrockProviderSetBlockedEvent {
  lane: string;
  setId: string;
  reason: string;
  recertifiedSetId: string | null;
}

export const BEDROCK_LANE_PIN_CHANGED = "bedrock.lane.pin_changed";

export interface BedrockLanePinChangedEvent {
  lane: string;
  pinnedSetId: string | null;
}
