import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { ScenarioDraftSummary, DefinitionSummary, DefinitionDetail } from "@apeyron-engineering/shared-types";
import {
  CONTENT_KIND,
  NPC_SCHEMA_VERSION_V2,
  migrateLegacyNpcToV2,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";
import { AuthoringScenarioRepository } from "engine/modules/authoring/database/repositories/authoring-scenario.repository.ts";
import { DefinitionRepository } from "engine/modules/authoring/database/repositories/definition.repository.ts";
import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import type {
  CreateScenarioDto,
  UpdateScenarioDto,
  CreateDefinitionDto,
  UpdateDefinitionDto,
} from "engine/modules/authoring/dtos/authoring.dto.ts";
import type { AuthoringScenario } from "engine/modules/authoring/database/entities/authoring-scenario.entity.ts";
import type { Definition } from "engine/modules/authoring/database/entities/definition.entity.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";

@Injectable()
export class ScenarioService {
  private readonly logger = new Logger(ScenarioService.name);

  constructor(
    private readonly scenarios: AuthoringScenarioRepository,
    private readonly definitions: DefinitionRepository,
    private readonly assets: AssetRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
    private readonly references: ReferenceDiagnosticService,
  ) {}

  async list(): Promise<ScenarioDraftSummary[]> {
    const rows = await this.scenarios.listWithCounts();
    return rows.map((s) => this.toSummary(s, s.definitionCount, null));
  }

  async getOrThrow(id: string): Promise<AuthoringScenario> {
    const scenario = await this.scenarios.findById(id);
    if (!scenario) throw new NotFoundException("Scenario not found");
    return scenario;
  }

  async create(dto: CreateScenarioDto): Promise<ScenarioDraftSummary> {
    const clash = await this.scenarios.findBySlug(dto.slug);
    if (clash) {
      throw new ConflictException(`A scenario with slug "${dto.slug}" already exists.`);
    }
    const saved = await this.scenarios.create({
      slug: dto.slug,
      title: dto.title,
      description: dto.description ?? null,
    });
    this.logger.log(`Scenario draft ${saved.id} created`);
    return this.toSummary(saved, 0, null);
  }

  async update(id: string, dto: UpdateScenarioDto): Promise<ScenarioDraftSummary> {
    const scenario = await this.getOrThrow(id);
    if (dto.slug && dto.slug !== scenario.slug) {
      const clash = await this.scenarios.findBySlug(dto.slug);
      if (clash) throw new ConflictException(`A scenario with slug "${dto.slug}" already exists.`);
    }
    await this.scenarios.edit(id, dto);
    const fresh = await this.getOrThrow(id);
    const count = await this.definitions.findByScenario(id);
    return this.toSummary(fresh, count.length, null);
  }

  async delete(id: string): Promise<void> {
    const affected = await this.scenarios.remove(id);
    if (affected === 0) throw new NotFoundException("Scenario not found");
    this.logger.warn(`Scenario draft ${id} deleted with its definitions`);
  }

  async listDefinitions(scenarioId: string, kind?: string): Promise<DefinitionSummary[]> {
    await this.getOrThrow(scenarioId);
    const rows = await this.definitions.findByScenario(scenarioId, kind);
    return rows.map((d) => this.toDefinitionSummary(d));
  }

  async getDefinition(id: string): Promise<DefinitionDetail> {
    const def = await this.definitions.findById(id);
    if (!def) throw new NotFoundException("Definition not found");
    return this.toDefinitionDetail(def);
  }

  async createDefinition(scenarioId: string, dto: CreateDefinitionDto): Promise<DefinitionDetail> {
    await this.getOrThrow(scenarioId);

    const spec = this.kinds.get(dto.kind);
    this.kinds.assertOwner(dto.kind, "definition");
    const body = this.withValidatedModules(this.kinds.validate(dto.kind, dto.body));

    if (spec.singleton) {
      const already = await this.definitions.findByScenario(scenarioId, dto.kind);
      if (already.length > 0) {
        throw new ConflictException(`This scenario can have only one definition of kind "${dto.kind}".`);
      }
    }
    if (await this.definitions.existsByKey(scenarioId, dto.kind, dto.key)) {
      throw new ConflictException(`A "${dto.kind}" definition with key "${dto.key}" already exists in this scenario.`);
    }

    const assetHash = await this.resolveAssetHash(spec, dto.assetHash ?? null, body);

    const saved = await this.definitions.add({
      scenarioId,
      kind: dto.kind,
      key: dto.key,
      label: dto.label,
      schemaVersion: spec.schemaVersion,
      body,
      assetHash,
    });
    this.logger.log(`Definition ${saved.id} (${dto.kind}/${dto.key}) created`);
    return this.toDefinitionDetail(saved);
  }

  async updateDefinition(id: string, dto: UpdateDefinitionDto): Promise<DefinitionDetail> {
    const def = await this.definitions.findById(id);
    if (!def) throw new NotFoundException("Definition not found");
    const spec = this.kinds.get(def.kind);
    this.kinds.assertOwner(def.kind, "definition");

    const patch: Partial<Definition> = {};
    if (dto.label !== undefined) patch.label = dto.label;

    if (dto.key !== undefined && dto.key !== def.key) {
      if (await this.definitions.existsByKey(def.scenarioId, def.kind, dto.key)) {
        throw new ConflictException(
          `A "${def.kind}" definition with key "${dto.key}" already exists in this scenario.`,
        );
      }
      patch.key = dto.key;
    }

    if (dto.body !== undefined) {
      patch.body = this.withValidatedModules(this.kinds.validate(def.kind, dto.body));
      patch.schemaVersion = spec.schemaVersion;
    }

    if (dto.assetHash !== undefined) {
      patch.assetHash = await this.resolveAssetHash(spec, dto.assetHash, patch.body ?? def.body);
    }

    if (Object.keys(patch).length > 0) {
      await this.definitions.edit(id, patch);
    }
    return this.getDefinition(id);
  }

  async deleteDefinition(id: string): Promise<void> {
    const affected = await this.definitions.remove(id);
    if (affected === 0) throw new NotFoundException("Definition not found");
  }

  private withValidatedModules(body: Record<string, unknown>): Record<string, unknown> {
    if (!("modules" in body)) return body;
    return { ...body, modules: this.modules.validateAll(body.modules) };
  }

  private async resolveAssetHash(
    spec: { usesAsset?: boolean },
    provided: string | null,
    body: Record<string, unknown>,
  ): Promise<string | null> {
    const fromBody = typeof body.assetHash === "string" ? body.assetHash : null;
    const hash = provided ?? fromBody;
    if (!spec.usesAsset) return null;
    if (!hash) {
      throw new BadRequestException("This content kind requires an asset.");
    }
    const asset = await this.assets.findByHash(hash);
    if (!asset) {
      throw new BadRequestException(`No asset with hash "${hash}" in this workspace.`);
    }
    return hash;
  }

  private toSummary(s: AuthoringScenario, definitionCount: number, latestVersion: string | null): ScenarioDraftSummary {
    return {
      id: s.id,
      slug: s.slug,
      title: s.title,
      description: s.description,
      definitionCount,
      latestVersion,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  private toDefinitionSummary(d: Definition): DefinitionSummary {
    const projected = this.projectDefinition(d);
    return {
      id: d.id,
      kind: d.kind,
      key: d.key,
      label: d.label,
      schemaVersion: projected.schemaVersion,
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  private async toDefinitionDetail(d: Definition): Promise<DefinitionDetail> {
    const projected = this.projectDefinition(d);
    return {
      ...this.toDefinitionSummary(d),
      body: projected.body,
      assetHash: d.assetHash,
      diagnostics: await this.references.forBody(
        this.kinds,
        {
          resource: "definition",
          kind: d.kind,
          key: d.key,
          label: d.label,
          scenarioId: d.scenarioId,
        },
        projected.body,
      ),
    };
  }

  private projectDefinition(d: Definition): { schemaVersion: number; body: Record<string, unknown> } {
    if (d.kind !== CONTENT_KIND.NPC || d.schemaVersion >= NPC_SCHEMA_VERSION_V2) {
      return { schemaVersion: d.schemaVersion, body: d.body };
    }
    const portableId = `theatron:${d.key.toLowerCase().replace(/[^a-z0-9_./-]+/g, "-")}` as NamespacedKey;
    return {
      schemaVersion: NPC_SCHEMA_VERSION_V2,
      body: migrateLegacyNpcToV2(d.body, portableId) as unknown as Record<string, unknown>,
    };
  }
}
