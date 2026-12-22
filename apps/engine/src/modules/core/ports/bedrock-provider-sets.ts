import type { BedrockPromotionRule } from "@apeyron-engineering/shared-types";
import type { BedrockProviderSet } from "engine/modules/core/database/entities/bedrock-provider-set.entity.ts";
import type { BedrockSetMemberIds } from "engine/modules/core/domain/bedrock/bedrock-set-members.ts";

/** What makes two Sets the same Set on a lane. */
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

/** A certification a transition caused, so the caller can announce it after commit. */
export interface BedrockCertification {
  set: BedrockProviderSet;
  supersededSetId: string | null;
}

export type BedrockBlockResult =
  | { outcome: "blocked"; blocked: BedrockProviderSet; recertified: BedrockCertification | null }
  | { outcome: "already-blocked" }
  | { outcome: "no-predecessor" };

/**
 * The Bedrock Provider Sets a lane serves, and the transitions between them. A Set changes only
 * through these named moves, and each one locks the rows it reads, so a sync pass, a rollback and
 * an owner's click serialize on the lane.
 */
export abstract class BedrockProviderSets {
  abstract findById(id: string): Promise<BedrockProviderSet | null>;
  abstract listAll(): Promise<BedrockProviderSet[]>;
  abstract currentCertified(lane: string): Promise<BedrockProviderSet | null>;
  abstract isLanePinned(lane: string): Promise<boolean>;
  /** Records `candidate` as the lane's next Set, or returns the row already recorded for the same members. */
  abstract recordCandidate(candidate: NewBedrockCandidate): Promise<BedrockProviderSet>;
  /** Makes a candidate the lane's certified Set. `null` when another pass certified it first. */
  abstract certify(candidateId: string, rule: BedrockPromotionRule): Promise<BedrockCertification | null>;
  /** Blocks a Set, re-certifying the newest earlier one when it was the lane's certified Set. */
  abstract block(
    setId: string,
    reason: string,
    rule: Extract<BedrockPromotionRule, "rollback" | "admin">,
  ): Promise<BedrockBlockResult>;
  /** Pins the lane to a Set. True when the pin moved. */
  abstract pin(lane: string, setId: string): Promise<boolean>;
  /** Unpins the lane. True when a pin was removed. */
  abstract unpin(lane: string): Promise<boolean>;
}
