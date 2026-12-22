import type { BedrockUpstreamProject } from "@apeyron-engineering/shared-types";
import type { BedrockUpstreamArtifact } from "engine/modules/core/database/entities/bedrock-upstream-artifact.entity.ts";

export type NewBedrockUpstreamArtifact = Omit<BedrockUpstreamArtifact, "id" | "fetchedAt">;

export abstract class BedrockUpstreamArtifacts {
  abstract findBuild(project: BedrockUpstreamProject, upstreamBuild: string): Promise<BedrockUpstreamArtifact | null>;
  abstract record(row: NewBedrockUpstreamArtifact): Promise<void>;
  abstract hasAny(project: BedrockUpstreamProject): Promise<boolean>;
  abstract newestBuildNumber(project: "geyser" | "floodgate"): Promise<number | null>;
  abstract newestRecordedAt(project: BedrockUpstreamProject): Promise<Date | null>;
  abstract newestUsable(project: BedrockUpstreamProject): Promise<BedrockUpstreamArtifact | null>;
}
