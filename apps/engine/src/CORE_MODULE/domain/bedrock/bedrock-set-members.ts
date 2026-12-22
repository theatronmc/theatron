import type { BedrockProtocolAdapter } from "@apeyron-engineering/shared-types";

/** The member columns of a Bedrock Provider Set: what makes two Sets on one lane the same Set. */
export interface BedrockSetMemberIds {
  geyserArtifactId: string;
  floodgateArtifactId: string;
  adapter: BedrockProtocolAdapter | null;
  viaversionArtifactId: string | null;
  viabackwardsArtifactId: string | null;
}

/** The Set's member artifact ids, Geyser first, the Via members only when present. */
export function setMemberIds(set: BedrockSetMemberIds): string[] {
  return [set.geyserArtifactId, set.floodgateArtifactId, set.viaversionArtifactId, set.viabackwardsArtifactId].filter(
    (id): id is string => id !== null,
  );
}

/** @public */
export function sameSetMembers(a: BedrockSetMemberIds, b: BedrockSetMemberIds): boolean {
  return (
    a.geyserArtifactId === b.geyserArtifactId &&
    a.floodgateArtifactId === b.floodgateArtifactId &&
    a.adapter === b.adapter &&
    a.viaversionArtifactId === b.viaversionArtifactId &&
    a.viabackwardsArtifactId === b.viabackwardsArtifactId
  );
}
