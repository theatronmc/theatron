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

/**
 * The Official Copy lock (ADR-0139 §5), in one place: on an Official Copy an update is accepted only
 * if every path of the next body except `presentation.name`, `presentation.nameStyle` and `recipes`
 * deep-equals the pinned version's body under canonical JSON; the mechanic-preset endpoints and the
 * batch import answer the same code before touching the row. There is no route that releases it.
 */
@Injectable()
export class OfficialCopyLock {
  constructor(private readonly versions: OfficialCopySource) {}

  /** 409 `official-copy.locked` when an Official Copy is asked for anything but its own three fields. */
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

  /** What the workspace shows under the badge: the version and the Platform Item's slug, or undefined for a native item. */
  async describe(row: ContentDefinition): Promise<OfficialCopyInfo | undefined> {
    if (!row.platformItemVersionId) return undefined;
    const found = await this.versions.pinnedVersion(row.platformItemVersionId);
    return found?.info;
  }

  /** A catalogue page's Official Copies and the Coverage their versions were sold with, by row id. */
  async bedrockCoverages(rows: ContentDefinition[]): Promise<Map<string, BedrockCoverage | null>> {
    const coverages = await this.versions.coverageByIds(
      rows.flatMap((row) => (row.platformItemVersionId ? [row.platformItemVersionId] : [])),
    );
    return new Map(
      rows.map((row) => [row.id, (row.platformItemVersionId && coverages.get(row.platformItemVersionId)) || null]),
    );
  }

  /** A preset preflight or a batch import aimed at an Official Copy: refused before any graph is compiled. */
  assertNotOfficialCopy(row: ContentDefinition | null | undefined, path = "interactions"): void {
    if (row?.platformItemVersionId) throw officialCopyLocked(path);
  }

  private async pinnedBody(current: ContentDefinition): Promise<ContentDefinitionDocument> {
    const found = await this.versions.pinnedVersion(current.platformItemVersionId!);
    if (!found) throw officialCopyLocked("body");
    const key = current.key as ContentDefinitionDocument["id"];
    return rewriteItemKey({ ...found.body, id: key }, `${CUSTOM_ITEM_NAMESPACE}:${found.info.platformItemSlug}`, key);
  }
}
