import { ConflictException, Injectable } from "@nestjs/common";
import {
  CUSTOM_ITEM_NAMESPACE,
  type BedrockCoverage,
  type ContentDefinitionDocument,
  type OfficialCopyInfo,
} from "@apeyron-engineering/shared-types";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { OfficialCopySource } from "engine/modules/authoring/ports/official-copy-source.ts";
import { findLockedChange, rewriteItemKey } from "engine/modules/authoring/domain/official-copy.ts";

const officialCopyLocked = (path: string) =>
  new ConflictException({ code: "official-copy.locked", path, message: `Official item: "${path}" cannot be edited` });

@Injectable()
export class OfficialCopyLock {
  constructor(private readonly versions: OfficialCopySource) {}

  async assertUpdateAllowed(
    current: ContentDefinition,
    next: ContentDefinitionDocument,
    dto: { mechanicPresets?: unknown; presetServerId?: unknown },
  ): Promise<void> {
    if (!current.platformItemVersionId) return;
    if (dto.mechanicPresets !== undefined) throw officialCopyLocked("interactions");
    const pinned = await this.pinnedBody(current);
    const path = findLockedChange(pinned, next);
    if (path) throw officialCopyLocked(path);
  }

  async describe(row: ContentDefinition): Promise<OfficialCopyInfo | undefined> {
    if (!row.platformItemVersionId) return undefined;
    const found = await this.versions.pinnedVersion(row.platformItemVersionId);
    return found?.info;
  }

  async bedrockCoverages(rows: ContentDefinition[]): Promise<Map<string, BedrockCoverage | null>> {
    const coverages = await this.versions.coverageByIds(
      rows.flatMap((row) => (row.platformItemVersionId ? [row.platformItemVersionId] : [])),
    );
    return new Map(
      rows.map((row) => [row.id, (row.platformItemVersionId && coverages.get(row.platformItemVersionId)) || null]),
    );
  }

  assertNotOfficialCopy(row: ContentDefinition | null | undefined, path = "interactions"): void {
    if (row?.platformItemVersionId) throw officialCopyLocked(path);
  }

  private async pinnedBody(current: ContentDefinition): Promise<ContentDefinitionDocument> {
    const versionId = current.platformItemVersionId;
    const found = versionId ? await this.versions.pinnedVersion(versionId) : null;
    if (!found) throw officialCopyLocked("body");
    const key = current.key as ContentDefinitionDocument["id"];
    return rewriteItemKey({ ...found.body, id: key }, `${CUSTOM_ITEM_NAMESPACE}:${found.info.platformItemSlug}`, key);
  }
}
