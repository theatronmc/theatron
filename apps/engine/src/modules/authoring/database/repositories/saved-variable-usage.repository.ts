import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { CONTENT_KIND, scanStoryVariableUsages, type FlowVariableUsage } from "@apeyron-engineering/shared-types";
import { PublishCaptureRepository } from "./publish-capture.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";

/** Same saved, tenant-scoped reference inventory powers the catalog and transactional deletion. */
@Injectable()
export class SavedVariableUsageRepository {
  constructor(
    private readonly capture: PublishCaptureRepository,
    private readonly kinds: ContentKindRegistry,
  ) {}

  async outsideBook(compositionId: string, manager: EntityManager): Promise<FlowVariableUsage[]> {
    const rows = await this.capture.captureRowsInTransaction(
      manager,
      compositionId,
      ({ components, placements, definitions }) =>
        new Set(
          [...components, ...placements, ...definitions].flatMap((row) =>
            this.kinds
              .extractDependencies(row.kind, row.body)
              .filter((dependency) => dependency.reference.resource === "definition")
              .map((dependency) => dependency.reference.key),
          ),
        ),
    );
    const resources = [
      ...rows.components
        .filter(
          (row) =>
            row.key !== "server:global-flow" &&
            ![
              CONTENT_KIND.FLOW_BOOK,
              CONTENT_KIND.FLOW_PAGE,
              CONTENT_KIND.VARIABLE,
              CONTENT_KIND.EXTERNAL_VALUE,
              CONTENT_KIND.QUEST,
            ].includes(row.kind as typeof CONTENT_KIND.FLOW_BOOK),
        )
        .map((row) => ({ owner: "component" as const, row })),
      ...rows.placements.map((row) => ({ owner: "placement" as const, row })),
      ...rows.definitions.map((row) => ({ owner: "definition" as const, row })),
    ];
    return resources.flatMap(({ owner, row }) =>
      scanStoryVariableUsages(row.body).map(({ variableKey, access }): FlowVariableUsage => ({
        variableKey,
        access,
        nodeId: row.id,
        nodeType: row.kind,
        nodeLabel: row.label,
        pageId: "",
        pageLabel: row.label,
        chapterId: null,
        chapterLabel: null,
        authoredResource: { owner, id: row.id, key: row.key, kind: row.kind },
      })),
    );
  }
}
