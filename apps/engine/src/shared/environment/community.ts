export const communityOperatorId = (): string | undefined => process.env.COMMUNITY_OPERATOR_ID;

export const communityReporting = (): string | undefined => process.env.COMMUNITY_REPORTING;

export function communityPolicySettings(): Record<string, string | undefined> {
  const { env } = process;
  return {
    COMMUNITY_MAX_SERVERS: env.COMMUNITY_MAX_SERVERS,
    COMMUNITY_MAX_COLLABORATORS: env.COMMUNITY_MAX_COLLABORATORS,
    COMMUNITY_MAX_PACK_BYTES: env.COMMUNITY_MAX_PACK_BYTES,
    COMMUNITY_FLOW_TIER: env.COMMUNITY_FLOW_TIER,
    COMMUNITY_NPC_GESTURES: env.COMMUNITY_NPC_GESTURES,
    COMMUNITY_ADVANCED_TRIGGERS: env.COMMUNITY_ADVANCED_TRIGGERS,
    COMMUNITY_PLAYER_EMOTES: env.COMMUNITY_PLAYER_EMOTES,
  };
}
