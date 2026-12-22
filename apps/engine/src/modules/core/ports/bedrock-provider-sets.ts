import type { BedrockPromotionRule } from "@apeyron-engineering/shared-types";
import type { BedrockProviderSet } from "engine/modules/core/database/entities/bedrock-provider-set.entity.ts";
import type { BedrockSetMemberIds } from "engine/modules/core/domain/bedrock/bedrock-set-members.ts";

export interface BedrockSetMembers extends BedrockSetMemberIds {
  lane: string;
}

export interface NewBedrockCandidate extends BedrockSetMembers {
  geyserJavaVersion: string;
  bedrockVersions: string[];
  bedrockProtocol: number;
  viaBlockVersions: string[] | null;
  heldReason: string | null;
}

export interface BedrockCertification {
  set: BedrockProviderSet;
  supersededSetId: string | null;
}

export type BedrockBlockResult =
  | { outcome: "blocked"; blocked: BedrockProviderSet; recertified: BedrockCertification | null }
  | { outcome: "already-blocked" }
  | { outcome: "no-predecessor" };

export abstract class BedrockProviderSets {
  abstract findById(id: string): Promise<BedrockProviderSet | null>;
  abstract listAll(): Promise<BedrockProviderSet[]>;
  abstract currentCertified(lane: string): Promise<BedrockProviderSet | null>;
  abstract isLanePinned(lane: string): Promise<boolean>;
  abstract recordCandidate(candidate: NewBedrockCandidate): Promise<BedrockProviderSet>;
  abstract certify(candidateId: string, rule: BedrockPromotionRule): Promise<BedrockCertification | null>;
  abstract block(
    setId: string,
    reason: string,
    rule: Extract<BedrockPromotionRule, "rollback" | "admin">,
  ): Promise<BedrockBlockResult>;
  abstract pin(lane: string, setId: string): Promise<boolean>;
  abstract unpin(lane: string): Promise<boolean>;
}
