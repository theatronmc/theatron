import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type {
  ScenarioDraftSummary,
  DefinitionSummary,
  DefinitionDetail,
} from "@apeyron-engineering/shared-types";
import {
  CONTENT_KIND,
  NPC_SCHEMA_VERSION_V2,
  migrateLegacyNpcToV2,
  type NamespacedKey,
} from "@apeyron-engineering/shared-types";
import { AuthoringScenarioRepository } from "../database/repositories/authoring-scenario.repository.ts";
import { DefinitionRepository } from "../database/repositories/definition.repository.ts";
import { AssetRepository } from "../database/repositories/asset.repository.ts";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import { ModuleRegistry } from "../modules/module.registry.ts";
import type {
  CreateScenarioDto,
  UpdateScenarioDto,
  CreateDefinitionDto,
  UpdateDefinitionDto,
} from "../dtos/authoring.dto.ts";
import type { AuthoringScenario } from "../database/entities/authoring-scenario.entity.ts";
import type { Definition } from "../database/entities/definition.entity.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";

/**
 * Draft scenarios and the definitions inside them (ADR-0014, sprint 02).
 *
 * Everything here is MUTABLE — this is the workspace. The immutable, publishable side lives
 * in PACKAGING, which reads what this holds and freezes it into a `ScenarioVersion`.
 *
 * A definition's `body` never reaches the database unvalidated: every write runs it through
 * the {@link ContentKindRegistry}, which is where "you can author anything" is kept honest —
 * the service does not know or branch on what a kind is, it just asks the registry.
 */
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

  // ---- scenarios ---------------------------------------------------------

  async list(): Promise<ScenarioDraftSummary[]> {
    const rows = await this.scenarios.listWithCounts();
    // `latestVersion` is null until PACKAGING lands the versions table and this joins to it.
    // Shipping the field now (rather than adding it later) keeps the wire contract stable.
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
      // A friendly 409 rather than letting the unique index throw a 500. The slug is the
      // package name, so a duplicate is a real authoring decision the user must resolve.
      throw new ConflictException(`A scenario with slug "${dto.slug}" already exists.`);
    }
    const saved = await this.scenarios.save({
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
    await this.scenarios.update({ id }, { ...dto });
    const fresh = await this.getOrThrow(id);
    const count = await this.definitions.findByScenario(id);
    return this.toSummary(fresh, count.length, null);
  }

  /**
   * Deleting a draft cascades to its definitions. Once PACKAGING lands, a draft that has
   * PUBLISHED versions must not be deletable — a version is what a stranger may already have
   * downloaded (ADR-0014) — but versions do not exist yet, so there is nothing to guard here
   * today. The guard goes in with the versions table, in the same slice, so it cannot be
   * forgotten.
   */
  async delete(id: string): Promise<void> {
    const affected = await this.scenarios.delete({ id });
    if (affected === 0) throw new NotFoundException("Scenario not found");
    this.logger.warn(`Scenario draft ${id} deleted with its definitions`);
  }

  // ---- definitions -------------------------------------------------------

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

  async createDefinition(
    scenarioId: string,
    dto: CreateDefinitionDto,
  ): Promise<DefinitionDetail> {
    await this.getOrThrow(scenarioId);

    // The registry validates the body (422 with a field list on failure) and settles the
    // schema version. The service never inspects `kind` beyond handing it over.
    const spec = this.kinds.get(dto.kind);
    this.kinds.assertOwner(dto.kind, "definition");
    const body = this.withValidatedModules(this.kinds.validate(dto.kind, dto.body));

    if (spec.singleton) {
      const already = await this.definitions.findByScenario(scenarioId, dto.kind);
      if (already.length > 0) {
        throw new ConflictException(
          `This scenario can have only one definition of kind "${dto.kind}".`,
        );
      }
    }
    if (await this.definitions.existsByKey(scenarioId, dto.kind, dto.key)) {
      throw new ConflictException(
        `A "${dto.kind}" definition with key "${dto.key}" already exists in this scenario.`,
      );
    }

    const assetHash = await this.resolveAssetHash(spec, dto.assetHash ?? null, body);

    const saved = await this.definitions.save({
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
      // Re-validated against the kind's CURRENT schema, and re-stamped with its version. A
      // body that was valid under an older schema is caught here, at edit time, rather than
      // silently at publish. Attached modules are re-validated the same way.
      patch.body = this.withValidatedModules(this.kinds.validate(def.kind, dto.body));
      patch.schemaVersion = spec.schemaVersion;
    }

    if (dto.assetHash !== undefined) {
      patch.assetHash = await this.resolveAssetHash(
        spec,
        dto.assetHash,
        patch.body ?? def.body,
      );
    }

    if (Object.keys(patch).length > 0) {
      // Double-cast through `unknown`: TypeORM's `QueryDeepPartialEntity` maps the jsonb
      // `body` field to `(() => string) | DeepPartial<…>`, which a plain validated object
      // whose values are `unknown` does not satisfy structurally. The repo itself uses the
      // same idiom for its where-clauses (see `tenant-scoped.repository.ts`).
      await this.definitions.update(
        { id },
        patch as unknown as Parameters<typeof this.definitions.update>[1],
      );
    }
    return this.getDefinition(id);
  }

  async deleteDefinition(id: string): Promise<void> {
    const affected = await this.definitions.delete({ id });
    if (affected === 0) throw new NotFoundException("Definition not found");
  }

  // ---- helpers -----------------------------------------------------------

  /**
   * If a body carries a `modules` array, validate each instance against the ModuleRegistry and
   * replace it with the STORED shape (config parsed, `schemaVersion` stamped). Kind-agnostic:
   * any kind whose body has `modules` gets this for free, so the region is not special-cased
   * and a future point/scenario module list works the same way. Bodies with no `modules` field
   * pass through untouched.
   */
  private withValidatedModules(body: Record<string, unknown>): Record<string, unknown> {
    if (!("modules" in body)) return body;
    return { ...body, modules: this.modules.validateAll(body.modules) };
  }

  /**
   * A kind that uses an asset must bind one that EXISTS in this tenant, and the hash on the
   * row is kept in step with the hash the body names (the `world` kind puts it in both). A
   * dangling asset reference is a package with a hole in it, so it is a 400 now rather than a
   * publish-time surprise.
   */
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

  private toSummary(
    s: AuthoringScenario,
    definitionCount: number,
    latestVersion: string | null,
  ): ScenarioDraftSummary {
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
      diagnostics: await this.references.forBody(this.kinds, {
        resource: "definition",
        kind: d.kind,
        key: d.key,
        label: d.label,
        scenarioId: d.scenarioId,
      }, projected.body),
    };
  }

  /**
   * Read-time, side-effect-free v1→v2 bridge. Existing drafts open in the new Studio without a
   * destructive batch rewrite; their next explicit save validates and persists schema v2.
   */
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
