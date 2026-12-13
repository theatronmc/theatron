import { createHash } from "node:crypto";
import { BadRequestException, Injectable } from "@nestjs/common";
import type {
  CompositionAuthoringSnapshot,
  CompositionComponentDetail,
  PlacementDetail,
  ServerCompositionSummary,
} from "@apeyron-engineering/shared-types";
import { AUTHORED_RESOURCE } from "@apeyron-engineering/shared-types";
import type { CompositionComponent } from "../database/entities/composition-component.entity.ts";
import type { ContentDefinition } from "../database/entities/content-definition.entity.ts";
import type { Placement } from "../database/entities/placement.entity.ts";
import type { ServerComposition } from "../database/entities/server-composition.entity.ts";
import { PublishCaptureRepository } from "../database/repositories/publish-capture.repository.ts";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";

@Injectable()
export class CompositionAuthoringSnapshotService {
  constructor(
    private readonly capture: PublishCaptureRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly references: ReferenceDiagnosticService,
  ) {}

  async get(compositionId: string): Promise<CompositionAuthoringSnapshot> {
    const rows = await this.capture.captureRows(
      compositionId,
      ({ components, placements }) =>
        diagnosticDefinitionKeys(this.kinds, [...components, ...placements]),
    );
    const [components, placements] = await Promise.all([
      Promise.all(
        rows.components.map((row) =>
          this.componentDetail(row, rows.definitions),
        ),
      ),
      Promise.all(
        rows.placements.map((row) =>
          this.placementDetail(row, rows.definitions),
        ),
      ),
    ]);

    return {
      composition: this.compositionSummary(rows.composition),
      components,
      placements,
      revision: revisionFor(
        rows.composition.id,
        rows.components,
        rows.placements,
        rows.definitions,
      ),
    };
  }

  private compositionSummary(row: ServerComposition): ServerCompositionSummary {
    return {
      id: row.id,
      serverId: row.serverId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async componentDetail(
    row: CompositionComponent,
    definitions: ContentDefinition[],
  ): Promise<CompositionComponentDetail> {
    this.assertStoredCompatible(row);
    const projected = this.kinds.projectStored(row.kind, row.schemaVersion, row.body);
    return {
      id: row.id,
      compositionId: row.compositionId,
      kind: row.kind,
      key: row.key,
      label: row.label,
      schemaVersion: projected.schemaVersion,
      lockVersion: row.lockVersion,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      body: projected.body,
      authoringMetadata: row.authoringMetadata,
      diagnostics: await this.references.forBodyFromDefinitions(
        this.kinds,
        {
          resource: "component",
          kind: row.kind,
          key: row.key,
          label: row.label,
        },
        projected.body,
        definitions,
      ),
    };
  }

  private async placementDetail(
    row: Placement,
    definitions: ContentDefinition[],
  ): Promise<PlacementDetail> {
    this.assertStoredCompatible(row);
    return {
      id: row.id,
      compositionId: row.compositionId,
      scenarioDraftId: row.scenarioDraftId,
      definitionId: row.definitionId,
      kind: row.kind,
      key: row.key,
      label: row.label,
      schemaVersion: row.schemaVersion,
      lockVersion: row.lockVersion,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      body: row.body,
      authoringMetadata: row.authoringMetadata,
      diagnostics: await this.references.forBodyFromDefinitions(
        this.kinds,
        {
          resource: "placement",
          kind: row.kind,
          key: row.key,
          label: row.label,
        },
        row.body,
        definitions,
      ),
    };
  }

  private assertStoredCompatible(row: CompositionComponent | Placement): void {
    const spec = this.kinds.get(row.kind);
    if (!this.kinds.supportsStoredVersion(row.kind, row.schemaVersion)) {
      throw new BadRequestException(
        `The resource "${row.label}" has an unsupported saved version (${row.schemaVersion}). Available version: ${spec.schemaVersion}.`,
      );
    }
  }
}

interface RevisionRow {
  id: string;
  lockVersion: number;
  deletedAt: Date | null;
  updatedAt: Date;
}

interface RevisionDefinition {
  id: string;
  lockVersion: number;
  archivedAt: Date | null;
  updatedAt: Date;
}

function revisionFor(
  compositionId: string,
  components: RevisionRow[],
  placements: RevisionRow[],
  definitions: RevisionDefinition[],
): string {
  const identity = {
    compositionId,
    components: revisionRows(components),
    placements: revisionRows(placements),
    definitions: definitions
      .map((definition) => ({
        id: definition.id,
        lockVersion: definition.lockVersion,
        archivedAt: definition.archivedAt?.toISOString() ?? null,
        updatedAt: definition.updatedAt.toISOString(),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

function diagnosticDefinitionKeys(
  kinds: ContentKindRegistry,
  rows: Array<CompositionComponent | Placement>,
): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const dependency of kinds.extractDependencies(row.kind, row.body)) {
      if (dependency.reference.resource === AUTHORED_RESOURCE.DEFINITION) {
        keys.add(dependency.reference.key);
      }
    }
  }
  return keys;
}

function revisionRows(rows: RevisionRow[]) {
  return rows
    .map((row) => ({
      id: row.id,
      lockVersion: row.lockVersion,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}
