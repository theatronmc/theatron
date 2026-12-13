import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CONTENT_KIND,
  type ContentKind,
  type CompositionComponentPage,
  type CompositionComponentDetail,
  type CompositionComponentSummary,
  type CreateCompositionComponentInput,
  type UpdateCompositionComponentInput,
  type UpdateCompositionComponentMetadataInput,
} from "@apeyron-engineering/shared-types";
import { CompositionComponentPageQueryDto } from "../dtos/composition-component-page.dto.ts";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import { NPC_IS_A_PAGE } from "../domain/npc-page-rows.ts";
import { CompositionComponentRepository } from "../database/repositories/composition-component.repository.ts";
import { ServerCompositionRepository } from "../database/repositories/server-composition.repository.ts";
import type { CompositionComponent } from "../database/entities/composition-component.entity.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";
import { CompositionSaveUnitRepository } from "../database/repositories/composition-save-unit.repository.ts";
import {
  decodeCompositionComponentCursor,
  encodeCompositionComponentCursor,
} from "./composition-component-page.cursor.ts";

@Injectable()
export class CompositionComponentService {
  constructor(
    private readonly components: CompositionComponentRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly references: ReferenceDiagnosticService,
    private readonly saveUnits: CompositionSaveUnitRepository,
  ) {}

  async list(
    compositionId: string,
    includeDeleted = false,
    kind?: string,
  ): Promise<CompositionComponentSummary[]> {
    await this.requireComposition(compositionId);
    const rows = (
      await this.components.findByComposition(
        compositionId,
        includeDeleted,
        kind,
      )
    ).filter((row) => row.kind !== CONTENT_KIND.QUEST);
    return rows.map((row) => {
      this.assertStoredCompatible(row);
      return this.toSummary(row);
    });
  }

  async page(
    compositionId: string,
    query: CompositionComponentPageQueryDto,
  ): Promise<CompositionComponentPage> {
    await this.requireComposition(compositionId);
    if (!this.kinds.has(query.kind)) {
      throw new BadRequestException(
        `Component type "${query.kind}" is not available.`,
      );
    }

    const after = decodeCompositionComponentCursor(query.cursor);
    const rows = (
      await this.components.findPageByComposition({
        compositionId,
        kind: query.kind,
        search: query.search || undefined,
        limit: query.limit,
        after,
      })
    ).filter((row) => row.kind !== CONTENT_KIND.QUEST);
    rows.forEach((row) => this.assertStoredCompatible(row));

    const visible = rows.slice(0, query.limit);
    const tail = visible.at(-1);
    return {
      items: visible.map((row) => this.toSummary(row)),
      nextCursor:
        rows.length > query.limit && tail
          ? encodeCompositionComponentCursor({
              label: tail.label.toLowerCase(),
              id: tail.id,
            })
          : null,
    };
  }

  async get(id: string): Promise<CompositionComponentDetail> {
    const row = await this.getRow(id);
    if (row.kind === CONTENT_KIND.QUEST)
      throw new NotFoundException("Component not found");
    this.assertStoredCompatible(row);
    return this.toDetail(row);
  }

  async create(
    compositionId: string,
    dto: CreateCompositionComponentInput,
  ): Promise<CompositionComponentDetail> {
    await this.requireComposition(compositionId);
    const spec = this.requireKindAndVersion(dto.kind, dto.schemaVersion);
    this.assertNotRetired(dto.key);
    this.assertExplicitSaveUnitKind(dto.kind);
    const existing = await this.components.findByCompositionKey(
      compositionId,
      dto.key,
      true,
    );
    if (existing) {
      throw new ConflictException(
        `A component with key "${dto.key}" already exists in this Composition.`,
      );
    }

    const body = this.kinds.validate(dto.kind, dto.body);
    if (dto.kind === CONTENT_KIND.VARIABLE) {
      await this.assertVariableEvolution(
        null,
        compositionId,
        dto.key,
        body,
        dto.authoringMetadata ?? {},
      );
    }
    const saved = await this.components.save({
      compositionId,
      kind: dto.kind,
      key: dto.key,
      label: dto.label,
      schemaVersion: spec.schemaVersion,
      body,
      authoringMetadata: dto.authoringMetadata ?? {},
      lockVersion: 1,
    });
    return this.toDetail(saved);
  }

  async update(
    id: string,
    dto: UpdateCompositionComponentInput,
  ): Promise<CompositionComponentDetail> {
    const current = await this.getRow(id);
    this.assertNotRetired(current.key);
    this.assertExplicitSaveUnitKind(current.kind);
    this.kinds.assertOwner(current.kind as ContentKind, "component");
    const spec = this.requireKindAndVersion(current.kind, dto.schemaVersion);
    if (dto.body === undefined) {
      if (dto.label !== undefined) {
        await this.components.update({ id }, { label: dto.label });
      }
      return this.get(id);
    }

    const patch: Partial<CompositionComponent> = {};
    if (dto.label !== undefined) patch.label = dto.label;
    patch.body = this.kinds.validate(current.kind, dto.body);
    if (current.kind === CONTENT_KIND.VARIABLE) {
      await this.assertVariableEvolution(
        current,
        current.compositionId,
        current.key,
        patch.body,
        current.authoringMetadata,
      );
    }
    patch.schemaVersion = spec.schemaVersion;

    const updated = await this.components.updateSemantic(
      id,
      dto.expectedLockVersion,
      patch,
    );
    if (!updated) {
      const stillExists = await this.components.findById(id);
      if (!stillExists) throw new NotFoundException("Component not found");
      throw new ConflictException(
        `The component "${stillExists.label}" was updated by someone else. Reload and try again.`,
      );
    }
    return this.get(id);
  }

  async updateMetadata(
    id: string,
    dto: UpdateCompositionComponentMetadataInput,
  ): Promise<CompositionComponentDetail> {
    const current = await this.getRow(id);
    this.assertNotRetired(current.key);
    this.assertExplicitSaveUnitKind(current.kind);
    this.kinds.assertOwner(current.kind as ContentKind, "component");
    const affected = await this.components.update({ id }, {
      authoringMetadata: dto.authoringMetadata,
    } as Parameters<typeof this.components.update>[1]);
    if (affected === 0) throw new NotFoundException("Component not found");
    return this.get(id);
  }

  async delete(id: string): Promise<CompositionComponentDetail> {
    const row = await this.getRow(id);
    this.assertExplicitSaveUnitKind(row.kind);
    this.kinds.assertOwner(row.kind as ContentKind, "component");
    // What others may still use is deleted under the composition lock, and refused while in use.
    if (row.kind === CONTENT_KIND.VARIABLE || row.kind === CONTENT_KIND.EXTERNAL_VALUE || row.key.startsWith("conversation:"))
      await this.saveUnits.deleteReferencedComponent(row.compositionId, id);
    else if (!row.deletedAt) await this.components.softDelete({ id });
    const deleted = await this.components.findById(id, true);
    if (!deleted) throw new NotFoundException("Component not found");
    return this.toDetail(deleted);
  }

  async restore(id: string): Promise<CompositionComponentDetail> {
    const row = await this.components.findById(id, true);
    if (!row) throw new NotFoundException("Component not found");
    this.assertNotRetired(row.key);
    this.assertExplicitSaveUnitKind(row.kind);
    this.kinds.assertOwner(row.kind as ContentKind, "component");
    await this.components.update({ id }, { deletedAt: null } as Parameters<
      typeof this.components.update
    >[1]);
    return this.get(id);
  }

  private async getRow(id: string): Promise<CompositionComponent> {
    const row = await this.components.findById(id);
    if (!row) throw new NotFoundException("Component not found");
    return row;
  }

  private async requireComposition(id: string): Promise<void> {
    const composition = await this.compositions.findById(id);
    if (!composition) throw new NotFoundException("Composition not found");
  }

  private requireKindAndVersion(
    kind: string,
    requestedVersion?: number,
  ): { schemaVersion: number } {
    if (!this.kinds.has(kind)) {
      throw new BadRequestException(
        `Component type "${kind}" is not available. Available types: ${this.kinds.names().join(", ")}.`,
      );
    }
    const spec = this.kinds.get(kind);
    this.kinds.assertOwner(kind, "component");
    if (
      requestedVersion !== undefined &&
      requestedVersion !== spec.schemaVersion
    ) {
      throw new BadRequestException(
        `Version ${requestedVersion} is not supported for "${kind}". Available version: ${spec.schemaVersion}.`,
      );
    }
    return spec;
  }

  private assertExplicitSaveUnitKind(kind: string): void {
    if (kind === CONTENT_KIND.NPC) throw new BadRequestException(NPC_IS_A_PAGE);
    if (kind === CONTENT_KIND.FLOW_BOOK || kind === CONTENT_KIND.FLOW_PAGE) {
      throw new BadRequestException(
        "Flow Books and Flow Pages can only be edited through their own Save Unit.",
      );
    }
  }

  private assertNotRetired(key: string): void {
    if (key === "server:global-flow") {
      throw new BadRequestException(
        "The legacy Global Flow is retired. Use the Flow Book.",
      );
    }
  }

  private async assertVariableEvolution(
    current: CompositionComponent | null,
    compositionId: string,
    key: string,
    candidate: Record<string, unknown>,
    authoringMetadata: Record<string, unknown>,
  ): Promise<void> {
    const currentType = current?.body.type;
    const currentScope = current?.body.scope;
    const structural =
      current !== null &&
      (currentType !== candidate.type || currentScope !== candidate.scope);
    const evolution = isRecord(candidate.evolution)
      ? candidate.evolution
      : undefined;
    if (!structural && !evolution) return;
    if (structural && isRecord(authoringMetadata.generatedByObjective)) {
      throw new BadRequestException(
        "A generated Variable's structure is edited from its source Objective.",
      );
    }
    if (!evolution) {
      throw new BadRequestException(
        "Changing the type or scope requires an explicit evolution policy.",
      );
    }
    const mode = evolution.mode;
    if (mode === "reset") return;
    if (mode !== "rename" && mode !== "migrate" && mode !== "retain") {
      throw new BadRequestException("Unsupported evolution policy.");
    }
    const fromKey = evolution.fromKey;
    if (typeof fromKey !== "string" || fromKey === key) {
      throw new BadRequestException(
        "The evolution policy requires a different source Variable.",
      );
    }
    const source = await this.components.findByCompositionKey(
      compositionId,
      fromKey,
    );
    if (!source || source.kind !== CONTENT_KIND.VARIABLE) {
      throw new BadRequestException(
        `The source Variable "${fromKey}" does not exist in the Composition.`,
      );
    }
    if (
      (mode === "rename" || mode === "migrate") &&
      (source.body.type !== candidate.type ||
        source.body.scope !== candidate.scope)
    ) {
      throw new BadRequestException(
        "Rename and migrate require a type and scope compatible with the source.",
      );
    }
  }

  private assertStoredCompatible(row: CompositionComponent): void {
    if (!this.kinds.has(row.kind)) {
      throw new BadRequestException(
        `The component "${row.label}" uses a type that is no longer available: "${row.kind}".`,
      );
    }
    const spec = this.kinds.get(row.kind);
    if (!this.kinds.supportsStoredVersion(row.kind, row.schemaVersion)) {
      throw new BadRequestException(
        `The component "${row.label}" has an unsupported saved version (${row.schemaVersion}). Available version: ${spec.schemaVersion}.`,
      );
    }
  }

  private toSummary(row: CompositionComponent): CompositionComponentSummary {
    return {
      id: row.id,
      compositionId: row.compositionId,
      kind: row.kind,
      key: row.key,
      label: row.label,
      schemaVersion: this.kinds.schemaVersionOf(row.kind),
      lockVersion: row.lockVersion,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toDetail(
    row: CompositionComponent,
  ): Promise<CompositionComponentDetail> {
    const projected = this.kinds.projectStored(
      row.kind,
      row.schemaVersion,
      row.body,
    );
    return {
      ...this.toSummary(row),
      body: projected.body,
      authoringMetadata: row.authoringMetadata,
      diagnostics: await this.references.forBody(
        this.kinds,
        {
          resource: "component",
          kind: row.kind,
          key: row.key,
          label: row.label,
        },
        projected.body,
      ),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
