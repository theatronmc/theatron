import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";
import type { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";

export type NewBedrockUpstreamArtifact = Omit<BedrockUpstreamArtifact, "id" | "fetchedAt">;

/** The verified upstream builds the Bedrock Provider Sets are made of. Append-only. */
export abstract class BedrockUpstreamArtifacts {
  abstract findBuild(project: BedrockUpstreamProject, upstreamBuild: string): Promise<BedrockUpstreamArtifact | null>;
  /** Inserts once per project and build; a concurrent pass that got there first wins silently. */
  abstract record(row: NewBedrockUpstreamArtifact): Promise<void>;
  abstract hasAny(project: BedrockUpstreamProject): Promise<boolean>;
  /** The highest recorded build number of a GeyserMC project, or `null`. */
  abstract newestBuildNumber(project: "geyser" | "floodgate"): Promise<number | null>;
  /** Upstream's publish time of the newest recorded build of `project`, usable or not. */
  abstract newestRecordedAt(project: BedrockUpstreamProject): Promise<Date | null>;
  /** The newest build of `project` a Set may use. */
  abstract newestUsable(project: BedrockUpstreamProject): Promise<BedrockUpstreamArtifact | null>;
}
