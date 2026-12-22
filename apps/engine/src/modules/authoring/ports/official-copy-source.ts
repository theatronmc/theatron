import type { BedrockCoverage, ContentDefinitionDocument, OfficialCopyInfo } from "@apeyron-engineering/shared-types";

export interface OfficialItemVersion {
  info: OfficialCopyInfo;
  body: Omit<ContentDefinitionDocument, "id">;
}

export abstract class OfficialCopySource {
  abstract pinnedVersion(id: string): Promise<OfficialItemVersion | null>;
  abstract coverageByIds(ids: string[]): Promise<Map<string, BedrockCoverage | null>>;
}
