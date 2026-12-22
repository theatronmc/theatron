import type { ItemPresetSelection } from "engine/modules/core";
import { ItemMechanicPresetService } from "./item-mechanic-preset.service.ts";
import { TenantAdminGuard } from "engine/modules/tenancy";
import { ItemKeyReservationRepository } from "engine/modules/authoring/database/repositories/item-key-reservation.repository.ts";
import {
  UnprocessableEntityException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  ITEM_PRESENTATION_LIMITS,
  replaceItemMechanicPresets,
  replaceItemBaseAttack,
  validateItemBaseAttack,
  DEFAULT_ITEM_MATERIAL,
  isItemMaterial,
  normalizeContentPublication,
  isItemNameStyle,
  itemRarityOf,
  normalizeItemModel,
  inspectItemModelTextures,
  guidedItemRecipeMaxStackSize,
  isGuidedItemRecipe,
  normalizeGuidedItemRecipe,
  validateContentDefinitionV2,
  validateItemInteractionPolicy,
  itemCommandsAllowed,
  itemVariantBindingId,
  itemVariantModelIds,
  RESOURCE_PACK_EXACT_TARGETS,
} from "@apeyron-engineering/shared-types";
import type {
  CreateCustomItemInput,
  CustomItemPage,
  CustomItemPageQuery,
  CreateLibraryDefinitionInput,
  ContentDefinitionDocument,
  ContentPropertyValue,
  LibraryDefinitionDetail,
  LibraryDefinitionSummary,
  UpdateLibraryDefinitionInput,
  UpdateLibraryDefinitionMetadataInput,
  UpdateCustomItemInput,
  CustomItemTextureAssignment,
  CustomItemVariantInput,
  CreateCustomItemImportInput,
  CustomItemImportResult,
} from "@apeyron-engineering/shared-types";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import {
  ContentDefinitionRepository,
  type GuidedRecipeWriteCheck,
} from "engine/modules/authoring/database/repositories/content-definition.repository.ts";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { ReferenceDiagnosticService } from "./reference-diagnostic.service.ts";
import { AssetService } from "./asset.service.ts";
import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";
import { gameplayIssues } from "./gameplay-issues.ts";
import { OfficialCopyLock } from "./official-copy-lock.ts";

@Injectable()
export class LibraryDefinitionService {
  constructor(
    private readonly definitions: ContentDefinitionRepository,
    private readonly itemPresets: ItemMechanicPresetService,
    private readonly itemKeys: ItemKeyReservationRepository,
    private readonly itemAdmin: TenantAdminGuard,
    private readonly kinds: ContentKindRegistry,
    private readonly references: ReferenceDiagnosticService,
    private readonly assets: AssetRepository,
    private readonly assetService: AssetService,
    private readonly officialCopyLock: OfficialCopyLock,
  ) {}

  async list(kind?: string): Promise<LibraryDefinitionSummary[]> {
    if (kind) this.requireKindAndVersion(kind);
    const rows = await this.definitions.list(kind);
    return Promise.all(
      rows.map(async (row) => {
        this.assertStoredCompatible(row);
        return {
          ...this.toSummary(row),
          diagnostics: await this.diagnostics(row),
        };
      }),
    );
  }

  async listCustomItems(query: CustomItemPageQuery): Promise<CustomItemPage> {
    const [rows, total] = await this.definitions.listItems(query);
    const coverages = await this.officialCopyLock.bedrockCoverages(rows);
    return {
      data: rows.map((row) => {
        const body = row.body as unknown as ContentDefinitionDocument;
        return {
          id: row.id,
          key: row.key,
          name: row.label,
          ...(body.presentation.nameStyle ? { nameStyle: body.presentation.nameStyle } : {}),
          description: body.presentation.description ?? null,
          material: body.carrier.material,
          textureHash: assetHash(body, "texture") ?? "",
          textureHashes: body.assets
            .filter((asset) => asset.kind === "texture")
            .map((asset) => asset.sha256 ?? asset.assetId),
          textureAssignments: textureAssignmentsFromBody(body),
          modelHash: assetHash(body, "model") ?? null,
          rarity: itemRarityOf(body.dataComponents),
          official: !!row.platformItemVersionId,
          bedrockCoverage: coverages.get(row.id) ?? null,
          lockVersion: row.lockVersion,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        };
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(id: string): Promise<LibraryDefinitionDetail> {
    const row = await this.getRow(id);
    this.assertStoredCompatible(row);
    return this.toDetail(row);
  }

  async create(dto: CreateLibraryDefinitionInput): Promise<LibraryDefinitionDetail> {
    this.rejectGenericItemWrite(dto.kind);
    const spec = this.requireKindAndVersion(dto.kind, dto.schemaVersion);
    this.assertItemWrite(dto.kind);
    const existing = await this.definitions.findByKey(dto.key);
    if (existing) {
      throw new ConflictException(`A Definition with key "${dto.key}" already exists.`);
    }

    const input = {
      kind: dto.kind,
      key: dto.key,
      label: dto.label,
      schemaVersion: spec.schemaVersion,
      body: await this.validateDefinitionBody(dto.kind, dto.body, dto.key),
      authoringMetadata: dto.authoringMetadata ?? {},
      lockVersion: 1,
      archivedAt: null,
    };
    const saved = await this.definitions.add(input);
    return this.toDetail(saved);
  }

  async createCustomItem(dto: CreateCustomItemInput): Promise<LibraryDefinitionDetail> {
    return (await this.createCustomItemAtBoundary(dto)).item;
  }

  async importCustomItems(dto: CreateCustomItemImportInput): Promise<CustomItemImportResult> {
    this.itemAdmin.canActivate();
    const identities = dto.models.map((model) => normalizeImportModelId(model.modelId));
    if (new Set(identities).size !== dto.models.length)
      throw new BadRequestException("Each model in the batch must have a distinct modelId.");
    // Server ids select tenant-owned resources. Resolve every selector before the
    // per-model partial-result boundary so a foreign id remains a fail-closed 404.
    for (const serverId of new Set(dto.models.flatMap(({ item }) => (item.serverId ? [item.serverId] : []))))
      await this.itemKeys.assertServerOwnership(serverId);
    await this.validateImportSources(dto.sourceFiles);
    const results: CustomItemImportResult["results"] = [];
    for (const [index, model] of dto.models.entries()) {
      try {
        const created = await this.createCustomItemAtBoundary(model.item, {
          operationId: dto.operationId,
          modelId: identities[index] ?? normalizeImportModelId(model.modelId),
          sourceFiles: dto.sourceFiles,
        });
        results.push({ modelId: model.modelId, status: created.reused ? "existing" : "created", item: created.item });
      } catch (cause) {
        const response = cause instanceof HttpException ? cause.getResponse() : undefined;
        const error =
          typeof response === "string"
            ? response
            : response && typeof response === "object" && "message" in response
              ? Array.isArray(response.message)
                ? response.message.join("; ")
                : String(response.message)
              : "Import failed";
        results.push({ modelId: model.modelId, status: "failed", error });
      }
    }
    return { operationId: dto.operationId, results };
  }

  private async createCustomItemAtBoundary(
    dto: CreateCustomItemInput,
    importIdentity?: {
      operationId: string;
      modelId: string;
      sourceFiles: CreateCustomItemImportInput["sourceFiles"];
    },
  ): Promise<{ item: LibraryDefinitionDetail; reused: boolean }> {
    this.itemAdmin.canActivate();
    if (importIdentity) {
      const existing = await this.itemKeys.findImportedDefinition(importIdentity.operationId, importIdentity.modelId);
      this.officialCopyLock.assertNotOfficialCopy(existing, "body");
      if (existing) return { item: await this.toDetail(existing), reused: true };
    }
    const presetSelection = this.presetSelection(dto, dto.serverId);
    const dataComponents = this.baseAttackComponents(dto, dto.dataComponents ?? {});
    // Validate the immutable template/catalog before opening the save transaction. The
    // repository rechecks and holds the exact selection until insertion commits; only
    // pure materialization runs after allocation, so no nested selection locks can wait.
    if (presetSelection)
      await this.itemPresets.materialize("custom:preset_preflight", [], dto.mechanicPresets!, presetSelection);
    if (dto.modelHash) await this.requireCustomItemAsset(dto.modelHash, "model");
    const textureAssignments = await this.resolveTextureAssignments(
      dto.modelHash,
      dto.textureHash,
      dto.textureHashes,
      dto.textureAssignments,
    );
    const variants = await this.resolveVariants(dto.variants);
    let textureBytes = 0;
    for (const { textureHash } of [...textureAssignments, ...variants.flatMap((variant) => variant.textureAssignments)])
      textureBytes += Number((await this.requireCustomItemAsset(textureHash, "texture")).sizeBytes);
    if (textureBytes > ITEM_PRESENTATION_LIMITS.itemTextureBytes)
      throw new BadRequestException("The Custom Item textures exceed 32 MiB in total.");
    const created = await this.itemKeys.createAllocatedDefinition(
      customItemPath(dto.name),
      // Validated with its allocated key, so a refusal rolls the reservation back.
      async (key) => {
        const candidate = customItemDocument(key, {
          ...dto,
          dataComponents,
          textureAssignments,
          variants,
          interactions: presetSelection ? replaceItemMechanicPresets(key, [], dto.mechanicPresets!) : dto.interactions,
        });
        if (candidate.recipes.some(isGuidedItemRecipe) && !dto.serverId)
          throw new BadRequestException("Select the server to check the recipe.");
        return {
          label: dto.name,
          schemaVersion: this.requireKindAndVersion("item").schemaVersion,
          body: await this.validateDefinitionBody("item", candidate, key),
          // Complete uploaded source stays immutable in the model asset binding. Runtime
          // projection validates and rewrites it separately; no duplicate mutable pointer.
          authoringMetadata: importIdentity
            ? {
                itemImport: {
                  operationId: importIdentity.operationId,
                  modelId: importIdentity.modelId,
                  sourceFiles: importIdentity.sourceFiles.map(({ path, assetHash }) => ({ path, assetHash })),
                },
              }
            : {},
        };
      },
      { serverId: dto.serverId, importIdentity, presetSelection },
    );
    return { item: await this.toDetail(created.row), reused: created.reused };
  }

  async updateCustomItem(id: string, dto: UpdateCustomItemInput): Promise<LibraryDefinitionDetail> {
    this.itemAdmin.canActivate();
    const current = await this.getRow(id);
    if (current.kind !== "item") throw new NotFoundException("Custom Item not found");
    if (current.lockVersion !== dto.expectedLockVersion)
      throw new ConflictException("The item was changed. Reload before saving.");
    if (dto.mechanicPresets !== undefined) this.officialCopyLock.assertNotOfficialCopy(current);
    const presetSelection = this.presetSelection(dto, dto.presetServerId);
    const body = current.body as unknown as ContentDefinitionDocument;
    const currentAssignments = textureAssignmentsFromBody(body);
    const currentTextureHashes = currentAssignments.map(({ textureHash }) => textureHash);
    const textureHash =
      dto.textureHash ?? dto.textureAssignments?.[0]?.textureHash ?? dto.textureHashes?.[0] ?? currentTextureHashes[0];
    if (!textureHash) throw new ConflictException("Custom Item has no texture");
    const modelHash = dto.modelHash === null ? undefined : (dto.modelHash ?? assetHash(body, "model"));
    if (modelHash) await this.requireCustomItemAsset(modelHash, "model");
    let assignmentInput = dto.textureAssignments;
    if (dto.modelHash === null) {
      assignmentInput = [
        {
          reference: "layer0",
          textureHash:
            dto.textureAssignments?.[0]?.textureHash ??
            dto.textureHashes?.[0] ??
            dto.textureHash ??
            currentTextureHashes[0] ??
            textureHash,
        },
      ];
    }
    if (!assignmentInput && !dto.textureHashes && dto.textureHash)
      assignmentInput = currentAssignments.map((assignment, index) =>
        index === 0 ? { ...assignment, textureHash } : assignment,
      );
    if (!assignmentInput && !dto.textureHashes && dto.modelHash !== undefined && dto.modelHash !== null) {
      const references = await this.modelTextureReferences(dto.modelHash);
      const byReference = new Map(
        currentAssignments.map((assignment) => [assignment.reference, assignment.textureHash]),
      );
      const missing = references.filter((reference) => !byReference.has(reference));
      if (missing.length) throw new BadRequestException(`The new model needs assignments for: ${missing.join(", ")}.`);
      assignmentInput = references.map((reference) => ({ reference, textureHash: byReference.get(reference)! }));
    }
    // A PATCH that names no texture and no model keeps the stored base bindings exactly — each `sourceRef` with
    // its hash, by slot — as omitted variants are kept. Re-deriving them by position against the model's
    // references would 400 forever on an item whose converter skipped an unresolved or oversized texture.
    const keepsStoredTextures =
      dto.textureAssignments === undefined &&
      dto.textureHashes === undefined &&
      dto.textureHash === undefined &&
      dto.modelHash === undefined;
    const textureAssignments = keepsStoredTextures
      ? currentAssignments
      : await this.resolveTextureAssignments(
          modelHash,
          textureHash,
          dto.textureHashes ?? (!assignmentInput ? currentTextureHashes : undefined),
          assignmentInput,
        );
    // Omission preserves the stored Presentation Variants exactly (ADR-0138); an explicit list replaces them.
    const variants = await this.resolveVariants(dto.variants ?? variantsFromBody(body));
    let textureBytes = 0;
    for (const { textureHash: hash } of [
      ...textureAssignments,
      ...variants.flatMap((variant) => variant.textureAssignments),
    ])
      textureBytes += Number((await this.requireCustomItemAsset(hash, "texture")).sizeBytes);
    if (textureBytes > ITEM_PRESENTATION_LIMITS.itemTextureBytes)
      throw new BadRequestException("The Custom Item textures exceed 32 MiB in total.");
    const presentation = body.presentation;
    const candidate = {
      expectedLockVersion: dto.expectedLockVersion,
      label: dto.name ?? current.label,
      schemaVersion: current.schemaVersion,
      body: customItemDocument(current.key, {
        name: dto.name ?? presentation.name,
        nameStyle: dto.nameStyle === null ? undefined : (dto.nameStyle ?? presentation.nameStyle),
        description: dto.description === null ? undefined : (dto.description ?? presentation.description),
        material: dto.material === undefined ? body.carrier.material : dto.material,
        textureHash,
        textureAssignments,
        ...(modelHash ? { modelHash } : {}),
        variants,
        lore: dto.lore === null ? undefined : (dto.lore ?? presentation.lore),
        dataComponents: dataComponentsWithConvenience(
          this.baseAttackComponents(dto, body.dataComponents),
          dto.rarity,
          dto.glint,
        ),
        interactions: presetSelection
          ? await this.itemPresets.materialize(
              current.key,
              body.interactions ?? [],
              dto.mechanicPresets!,
              presetSelection,
            )
          : (dto.interactions ?? body.interactions),
        // Omission preserves each stored list, legacy mechanics included: only an explicit empty list clears them.
        capabilities: dto.capabilities ?? body.capabilities,
        recipes: dto.recipes ?? body.recipes,
        persistentData: dto.persistentData ?? body.persistentData,
        mechanics: dto.mechanics ?? body.mechanics,
      }) as unknown as Record<string, unknown>,
    };
    const guided = dto.recipes?.find(isGuidedItemRecipe);
    if (guided && !dto.recipeServerId) throw new BadRequestException("Select the server to check the recipe.");
    const candidateBody = candidate.body as unknown as ContentDefinitionDocument;
    // An Official Copy: only name, name style and recipes are the tenant's; 409 before anything is saved.
    await this.officialCopyLock.assertUpdateAllowed(current, candidateBody, dto);
    return this.updateDefinition(
      current,
      candidate,
      presetSelection,
      guided && dto.recipeServerId
        ? {
            serverId: dto.recipeServerId,
            itemKey: current.key,
            recipes: candidateBody.recipes,
            maxStackSize: guidedItemRecipeMaxStackSize(candidateBody.dataComponents),
          }
        : undefined,
    );
  }

  private baseAttackComponents(
    dto: CreateCustomItemInput | UpdateCustomItemInput,
    existing: Record<string, ContentPropertyValue>,
  ): Record<string, ContentPropertyValue> {
    if (dto.dataComponents !== undefined && (dto.baseAttack !== undefined || dto.maxStackSize !== undefined))
      throw new BadRequestException("Send either a base attack or advanced components, not both.");
    let components = dto.dataComponents ?? existing;
    if (dto.baseAttack !== undefined) {
      const diagnostics = validateItemBaseAttack(dto.baseAttack);
      if (diagnostics.length) throw new BadRequestException({ message: "Check the base attack.", diagnostics });
      try {
        components = replaceItemBaseAttack(components, dto.baseAttack);
      } catch (error) {
        throw new BadRequestException({
          message: "Attack attributes can't be edited from the guided editor.",
          diagnostics: [
            {
              path: "baseAttack",
              code: "item.base-attack.conflict",
              message: error instanceof Error ? error.message : "Incompatible configuration.",
            },
          ],
        });
      }
    }
    return dto.maxStackSize === undefined
      ? components
      : {
          ...components,
          "minecraft:max_stack_size": { type: "integer" as const, value: dto.maxStackSize },
        };
  }

  private presetSelection(
    dto: CreateCustomItemInput | UpdateCustomItemInput,
    serverId?: string,
  ): ItemPresetSelection | undefined {
    if (dto.mechanicPresets === undefined) return undefined;
    if (dto.interactions !== undefined)
      throw new BadRequestException("Send either guided mechanics or programs, not both.");
    if (!serverId || !dto.expectedExtensionLockDigest)
      throw new BadRequestException("Select a server and refresh the mechanics catalog.");
    return { serverId, lockDigest: dto.expectedExtensionLockDigest };
  }

  private async modelTextureReferences(modelHash: string): Promise<string[]> {
    const { buffer } = await this.assetService.readPreview(modelHash);
    let model: unknown;
    try {
      model = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
    } catch {
      throw new BadRequestException("The model does not contain valid JSON.");
    }
    const inspection = inspectItemModelTextures(model);
    if (!inspection.valid) {
      const detail = inspection.reference ? ` (${inspection.reference})` : "";
      throw new BadRequestException(`Invalid model texture references: ${inspection.code}${detail}.`);
    }
    return inspection.references;
  }

  private async validateImportSources(sourceFiles: CreateCustomItemImportInput["sourceFiles"]): Promise<void> {
    const normalized = sourceFiles.map(({ path }) => path.normalize("NFC").toLocaleLowerCase("en-US"));
    if (new Set(normalized).size !== sourceFiles.length)
      throw new BadRequestException("Imported source paths must be distinct.");
    let totalBytes = 0;
    for (const source of sourceFiles) {
      const asset = await this.assets.findByHash(source.assetHash);
      if (!asset) throw new NotFoundException(`Imported source not found: ${source.path}`);
      totalBytes += Number(asset.sizeBytes);
    }
    if (totalBytes > 64 * 1024 * 1024) throw new BadRequestException("Imported sources exceed 64 MiB in total.");
  }

  /** Each variant model is checked like the base one and its textures resolved against its own references. */
  private async resolveVariants(variants: CustomItemVariantInput[] | undefined): Promise<CustomItemVariantInput[]> {
    const resolved: CustomItemVariantInput[] = [];
    for (const variant of variants ?? []) {
      await this.requireCustomItemAsset(variant.modelHash, "model");
      const primary = variant.textureAssignments[0]?.textureHash;
      if (!primary) throw new BadRequestException("Each presentation variant needs at least one texture.");
      resolved.push({
        state: variant.state,
        ...(variant.index !== undefined ? { index: variant.index } : {}),
        modelHash: variant.modelHash,
        textureAssignments: await this.resolveTextureAssignments(
          variant.modelHash,
          primary,
          undefined,
          variant.textureAssignments,
        ),
      });
    }
    return resolved;
  }

  private async resolveTextureAssignments(
    modelHash: string | undefined,
    primary: string,
    hashes?: string[],
    assignments?: CustomItemTextureAssignment[],
  ): Promise<CustomItemTextureAssignment[]> {
    const references = modelHash ? await this.modelTextureReferences(modelHash) : undefined;
    const values = assignments
      ? assignments.map((assignment) => ({ ...assignment }))
      : normalizeTextureHashes(primary, hashes).map((textureHash, index) => ({
          reference: references?.[index] ?? `layer${index}`,
          textureHash,
        }));
    if (values.length < 1 || values.length > ITEM_PRESENTATION_LIMITS.textures || values[0]?.textureHash !== primary)
      throw new BadRequestException(
        `Custom Item textures must contain textureHash first and no more than ${ITEM_PRESENTATION_LIMITS.textures} entries.`,
      );
    if (new Set(values.map(({ reference }) => reference)).size !== values.length)
      throw new BadRequestException("Custom Item texture references must be unique.");
    if (references) {
      const supplied = new Set(values.map(({ reference }) => reference));
      const missing = references.filter((reference) => !supplied.has(reference));
      const extra = values.filter(({ reference }) => !references.includes(reference)).map(({ reference }) => reference);
      if (missing.length || extra.length)
        throw new BadRequestException(
          `Unresolved active textures. Missing: ${missing.join(", ") || "none"}; unexpected: ${extra.join(", ") || "none"}.`,
        );
      const byReference = new Map(values.map((assignment) => [assignment.reference, assignment.textureHash]));
      return references.map((reference) => ({ reference, textureHash: byReference.get(reference)! }));
    }
    return values;
  }

  async update(id: string, dto: UpdateLibraryDefinitionInput): Promise<LibraryDefinitionDetail> {
    const current = await this.getRow(id);
    this.rejectGenericItemWrite(current.kind);
    return this.updateDefinition(current, dto);
  }

  private async updateDefinition(
    current: ContentDefinition,
    dto: UpdateLibraryDefinitionInput,
    presetSelection?: ItemPresetSelection,
    recipeCheck?: GuidedRecipeWriteCheck,
  ): Promise<LibraryDefinitionDetail> {
    const { id } = current;
    this.assertItemWrite(current.kind);
    const validatedBody =
      dto.body === undefined
        ? undefined
        : await this.validateDefinitionBody(current.kind, dto.body, current.key, current.platformItemVersionId);
    const spec = this.requireKindAndVersion(current.kind, dto.schemaVersion);
    if (dto.body === undefined) {
      if (dto.label !== undefined) {
        await this.definitions.relabel(id, dto.label);
      }
      return this.get(id);
    }

    const patch: Partial<ContentDefinition> = {};
    if (dto.label !== undefined) patch.label = dto.label;
    patch.body = validatedBody;
    patch.schemaVersion = spec.schemaVersion;

    if (Object.keys(patch).length === 0) return this.toDetail(current);
    const updated = await this.definitions.updateSemantic(
      id,
      dto.expectedLockVersion,
      patch,
      presetSelection,
      recipeCheck,
    );
    if (!updated) {
      const stillExists = await this.definitions.findById(id);
      if (!stillExists) throw new NotFoundException("Definition not found");
      throw new ConflictException(
        `The Definition "${stillExists.label}" was updated by someone else. Reload and try again.`,
      );
    }
    return this.get(id);
  }

  async updateMetadata(id: string, dto: UpdateLibraryDefinitionMetadataInput): Promise<LibraryDefinitionDetail> {
    const row = await this.getRow(id);
    this.assertItemWrite(row.kind);
    const affected = await this.definitions.replaceAuthoringMetadata(id, dto.authoringMetadata);
    if (affected === 0) throw new NotFoundException("Definition not found");
    return this.get(id);
  }

  async archive(id: string): Promise<LibraryDefinitionDetail> {
    const row = await this.getRow(id);
    this.assertItemWrite(row.kind);
    if (!row.archivedAt) await this.definitions.archive(id);
    return this.get(id);
  }

  async restore(id: string): Promise<LibraryDefinitionDetail> {
    const row = await this.getRow(id);
    this.assertItemWrite(row.kind);
    await this.definitions.unarchive(id);
    return this.get(id);
  }

  private async getRow(id: string): Promise<ContentDefinition> {
    const row = await this.definitions.findById(id);
    if (!row) throw new NotFoundException("Definition not found");
    return row;
  }

  private assertItemWrite(kind: string): void {
    if (kind === "item") this.itemAdmin.canActivate();
  }

  private rejectGenericItemWrite(kind: string): void {
    if (kind === "item") {
      throw new BadRequestException("Use the semantic /api/tenants/authoring/items interface for Custom Items.");
    }
  }

  private async requireCustomItemAsset(hash: string, kind: "texture" | "model") {
    const asset = await this.assets.findByHash(hash);
    if (!asset) throw new NotFoundException("Custom Item asset not found");
    const expectedType = kind === "texture" ? "image/png" : "application/json";
    const limit = kind === "texture" ? ITEM_PRESENTATION_LIMITS.textureBytes : ITEM_PRESENTATION_LIMITS.modelBytes;
    if (asset.contentType !== expectedType || Number(asset.sizeBytes) > limit) {
      throw new BadRequestException(
        kind === "texture"
          ? "The Custom Item texture must be a PNG of at most 2 MiB."
          : `The Custom Item model must be JSON of at most ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB.`,
      );
    }
    if (kind === "model") {
      const { buffer } = await this.assetService.readPreview(hash);
      let model: unknown;
      try {
        model = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
      } catch {
        throw new BadRequestException("The model does not contain valid JSON.");
      }
      if (!normalizeItemModel(model, "theatron:preview")) {
        throw new BadRequestException("Unsupported Minecraft model: check geometry, UVs, rotations and parent.");
      }
    }
    return asset;
  }

  private async validateDefinitionBody(
    kind: string,
    body: unknown,
    key: string,
    /** The row's `platform_item_version_id`: a command is admissible only on an Official Copy. */
    platformItemVersionId: string | null = null,
  ): Promise<Record<string, unknown>> {
    // Placements use the same kind with a different body; this boundary owns reusable definitions.
    if (kind === "item") {
      const result = validateContentDefinitionV2(body);
      if (!result.valid)
        throw new UnprocessableEntityException({
          message: "Invalid current item definition",
          issues: result.issues,
        });
      if ((body as { id: string }).id !== key)
        throw new UnprocessableEntityException("Item Resource Key and body.id must match; identity is immutable.");
      // ADR-0138: an Item Command is admissible only on a platform-authored Item — here, an Official Copy
      // pinned to a Platform Item Version (ADR-0139); every row created through this door is tenant-authored.
      const commandIssues = validateItemInteractionPolicy(body, {
        commandsAllowed: itemCommandsAllowed({ platformItemVersionId }),
      });
      if (commandIssues.length)
        throw new BadRequestException({ message: "Invalid current item definition", issues: commandIssues });
      await this.validateGameplayFields(key, body as Record<string, unknown>);
    }
    return this.kinds.validate(kind, body);
  }

  /**
   * Gameplay fields go through the projection publication runs, so what the plugin would refuse is refused at
   * save with the same code. Checks needing the exact target's registries or the rest of a publication stay there.
   */
  private async validateGameplayFields(key: string, body: Record<string, unknown>): Promise<void> {
    // Refused only when no lane accepts the whole Item: a material or ingredient newer than one lane is still an Item on the
    // others, and publication checks the server's own lane. Lanes are tried in order, so a valid Item costs one projection.
    let issues: ReturnType<typeof gameplayIssues<{ path: string; code: string; message: string }>> | undefined;
    for (const target of RESOURCE_PACK_EXACT_TARGETS) {
      const result = await normalizeContentPublication(
        [{ kind: "item", key, label: key, schemaVersion: 2, body }],
        target,
      );
      const lane = result.valid ? [] : gameplayIssues(result.issues, key);
      if (!lane.length) return;
      if (!issues || lane.length < issues.length) issues = lane;
    }
    issues = issues ?? [];
    if (issues.length > 0)
      throw new UnprocessableEntityException({ message: "Invalid current item definition", issues });
  }

  private requireKindAndVersion(kind: string, requestedVersion?: number): { schemaVersion: number } {
    if (!this.kinds.has(kind)) {
      throw new BadRequestException(
        `Content type "${kind}" is not available. Available types: ${this.kinds.names().join(", ")}.`,
      );
    }
    const spec = this.kinds.get(kind);
    this.kinds.assertOwner(kind, "definition");
    if (requestedVersion !== undefined && requestedVersion !== spec.schemaVersion) {
      throw new BadRequestException(
        `Version ${requestedVersion} is not supported for "${kind}". Available version: ${spec.schemaVersion}.`,
      );
    }
    return spec;
  }

  private assertStoredCompatible(row: ContentDefinition): void {
    if (!this.kinds.has(row.kind)) {
      throw new BadRequestException(
        `The Definition "${row.label}" uses a content type that is no longer available: "${row.kind}".`,
      );
    }
    const spec = this.kinds.get(row.kind);
    if (row.schemaVersion !== spec.schemaVersion) {
      throw new BadRequestException(
        `The Definition "${row.label}" has an unsupported saved version (${row.schemaVersion}). Available version: ${spec.schemaVersion}.`,
      );
    }
  }

  private toSummary(row: ContentDefinition): LibraryDefinitionSummary {
    return {
      id: row.id,
      kind: row.kind,
      key: row.key,
      label: row.label,
      schemaVersion: row.schemaVersion,
      lockVersion: row.lockVersion,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toDetail(row: ContentDefinition): Promise<LibraryDefinitionDetail> {
    return {
      ...this.toSummary(row),
      body: row.body,
      authoringMetadata: row.authoringMetadata,
      diagnostics: await this.diagnostics(row),
      ...(row.platformItemVersionId ? { officialCopy: await this.officialCopyLock.describe(row) } : {}),
    };
  }

  private diagnostics(row: ContentDefinition) {
    return this.references.forBody(
      this.kinds,
      {
        resource: "definition",
        kind: row.kind,
        key: row.key,
        label: row.label,
      },
      row.body,
    );
  }
}

export function customItemPath(name: string): string {
  const path = name
    .normalize("NFKD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  return trimUnderscores(path) || "item";
}

function trimUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "_") start += 1;
  while (end > start && value[end - 1] === "_") end -= 1;
  return value.slice(start, end);
}

/** An Item document before validation: `mechanics` carries what was sent, which the shared validator refuses unless empty. */
type CustomItemCandidate = Omit<ContentDefinitionDocument, "mechanics"> & { mechanics: unknown[] };

function customItemDocument(key: string, dto: CreateCustomItemInput): CustomItemCandidate {
  if (dto.nameStyle !== undefined && !isItemNameStyle(dto.nameStyle)) {
    throw new BadRequestException("Invalid name formatting");
  }

  const material = dto.material === undefined ? DEFAULT_ITEM_MATERIAL : dto.material;
  if (!isItemMaterial(material)) {
    throw new BadRequestException("Invalid base material: it is not an item in any supported version");
  }
  return {
    schemaVersion: 2,
    id: key as `${string}:${string}`,
    preset: "item",
    presentation: {
      name: dto.name,
      ...(dto.nameStyle !== undefined ? { nameStyle: dto.nameStyle } : {}),
      ...(dto.description?.trim() ? { description: dto.description.trim() } : {}),
      ...(dto.lore?.length ? { lore: dto.lore } : {}),
      textureAssetId: dto.textureAssignments?.[0]?.textureHash ?? dto.textureHash,
      ...(dto.modelHash ? { modelAssetId: dto.modelHash } : {}),
      ...(dto.variants?.length
        ? {
            variants: dto.variants.map((variant) => ({
              state: variant.state,
              ...(variant.index !== undefined ? { index: variant.index } : {}),
              model: itemVariantBindingId(variant),
            })),
          }
        : {}),
    },
    carrier: { material },
    dataComponents: dataComponentsWithConvenience(dto.dataComponents ?? {}, dto.rarity, dto.glint),
    capabilities: dto.capabilities ?? [],
    assets: [
      ...(
        dto.textureAssignments ??
        normalizeTextureHashes(dto.textureHash, dto.textureHashes).map((textureHash, index) => ({
          reference: `layer${index}`,
          textureHash,
        }))
      ).map(({ textureHash: hash, reference }, index) => ({
        id: index === 0 ? "texture" : `texture_${index}`,
        kind: "texture" as const,
        assetId: hash,
        sha256: hash,
        slot: `layer${index}`,
        sourceRef: reference,
      })),
      ...(dto.modelHash
        ? [
            {
              id: "model",
              kind: "model" as const,
              assetId: dto.modelHash,
              sha256: dto.modelHash,
            },
          ]
        : []),
      // One model binding per variant, its textures bound to it by `forModel` (ADR-0138).
      ...(dto.variants ?? []).flatMap((variant) => {
        const model = itemVariantBindingId(variant);
        return [
          { id: model, kind: "model" as const, assetId: variant.modelHash, sha256: variant.modelHash },
          ...variant.textureAssignments.map(({ textureHash: hash, reference }, index) => ({
            id: index === 0 ? `${model}_texture` : `${model}_texture_${index}`,
            kind: "texture" as const,
            assetId: hash,
            sha256: hash,
            slot: `layer${index}`,
            sourceRef: reference,
            forModel: model,
          })),
        ];
      }),
    ],
    recipes: (dto.recipes ?? []).map((recipe) =>
      isGuidedItemRecipe(recipe) && recipe.type === "shaped" ? normalizeGuidedItemRecipe(recipe) : recipe,
    ),
    mechanics: dto.mechanics ?? [],
    ...(dto.persistentData?.length ? { persistentData: dto.persistentData } : {}),
    ...(dto.interactions?.length ? { interactions: dto.interactions } : {}),
  };
}

function dataComponentsWithConvenience(
  base: Record<string, ContentPropertyValue>,
  rarity: CreateCustomItemInput["rarity"] | null | undefined,
  glint: boolean | null | undefined,
): Record<string, ContentPropertyValue> {
  const result = { ...base };
  if (rarity !== undefined) {
    if (rarity === null) delete result["minecraft:rarity"];
    else {
      result["minecraft:rarity"] = {
        type: "namespaced-key",
        value: `minecraft:${rarity}` as `${string}:${string}`,
      };
    }
  }
  if (glint !== undefined) {
    if (glint === null) delete result["minecraft:enchantment_glint_override"];
    else result["minecraft:enchantment_glint_override"] = { type: "boolean", value: glint };
  }
  return result;
}

/** The base model's or first base texture's hash: variant models and `forModel` textures are the variants' own. */
function assetHash(body: ContentDefinitionDocument, kind: "texture" | "model"): string | undefined {
  const variantModels = itemVariantModelIds(body.presentation.variants);
  const asset = body.assets.find(
    (entry) => entry.kind === kind && !variantModels.has(entry.id) && entry.forModel === undefined,
  );
  return asset && typeof asset.sha256 === "string" ? asset.sha256 : undefined;
}

/** The stored variants as the API takes them, so an edit that omits `variants` writes them back byte for byte. */
function variantsFromBody(body: ContentDefinitionDocument): CustomItemVariantInput[] {
  return (body.presentation.variants ?? []).map((variant) => {
    const model = body.assets.find((asset) => asset.kind === "model" && asset.id === variant.model);
    if (!model) throw new ConflictException(`The ${variant.state} variant no longer has its model.`);
    const textures = body.assets
      .filter((asset) => asset.kind === "texture" && asset.forModel === variant.model)
      .sort((left, right) => layerIndex(left.slot) - layerIndex(right.slot));
    return {
      state: variant.state,
      ...(variant.index !== undefined ? { index: variant.index } : {}),
      modelHash: model.sha256 ?? model.assetId,
      textureAssignments: textures.map((asset, index) => ({
        reference: typeof asset.sourceRef === "string" ? asset.sourceRef : (asset.slot ?? `layer${index}`),
        textureHash: asset.sha256 ?? asset.assetId,
      })),
    };
  });
}

function layerIndex(slot: string | undefined): number {
  const match = /^layer(\d+)$/.exec(slot ?? "");
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function normalizeTextureHashes(primary: string, hashes?: string[]): string[] {
  const values = hashes ?? [primary];
  if (values.length < 1 || values.length > ITEM_PRESENTATION_LIMITS.textures || values[0] !== primary) {
    throw new BadRequestException(
      `Custom Item textures must contain textureHash first and no more than ${ITEM_PRESENTATION_LIMITS.textures} entries.`,
    );
  }
  return [...values];
}

function textureAssignmentsFromBody(body: ContentDefinitionDocument): CustomItemTextureAssignment[] {
  return body.assets
    .filter((asset) => asset.kind === "texture" && asset.forModel === undefined)
    .sort((left, right) => layerIndex(left.slot) - layerIndex(right.slot))
    .map((asset, index) => ({
      reference: typeof asset.sourceRef === "string" ? asset.sourceRef : (asset.slot ?? `layer${index}`),
      textureHash: asset.sha256 ?? asset.assetId,
    }));
}

function normalizeImportModelId(modelId: string): string {
  return modelId.normalize("NFC").toLocaleLowerCase("en-US");
}
