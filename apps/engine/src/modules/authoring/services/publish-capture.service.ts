import { attributeQuestFlowDiagnostics, withCompiledFlowQuests } from "./quest-flow-compilation.ts";
import { validateQuestReferences } from "./runtime-compilation/story.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import {
  AUTHORED_RESOURCE,
  isServerResourcePackArchive,
  PUBLICATION_SCOPE,
  validateContentDefinitionV2,
  CONTENT_KIND,
  type AuthoringResourceDiagnostic,
  type AuthoredReference,
  type PublishCaptureCandidate,
  type ServerResourcePackArchive,
  NPC_ADVANCED_ORIENTATION_KEYS,
} from "@apeyron-engineering/shared-types";
import { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import {
  PublishCaptureRepository,
  type CaptureComponent,
  type CapturePlacement,
  type PublishCaptureRows,
} from "engine/modules/authoring/database/repositories/publish-capture.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import type { ExtractedContentDependency } from "engine/modules/authoring/schemas/content-kind.ts";
import { PresetSkinRepository } from "engine/modules/authoring/database/repositories/preset-skin.repository.ts";
import { PresetSkin } from "engine/modules/authoring/database/entities/preset-skin.entity.ts";
import { ServerRuntimeContributorRegistry } from "./server-runtime-contributor.registry.ts";
import { captureFlowBook } from "./flow-book-capture.ts";
import { captureNpcPages } from "./npc-page-capture.ts";
import { capturePlacePages } from "./place-page-capture.ts";
import { withPopulationPages } from "./population-page-capture.ts";
import { presetKeysIn } from "engine/modules/authoring/domain/preset-skin-keys.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

@Injectable()
export class PublishCaptureService {
  constructor(
    private readonly captures: PublishCaptureRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
    private readonly presetSkins: PresetSkinRepository,
    private readonly contributors: ServerRuntimeContributorRegistry,
  ) {}

  async capture(compositionId: string): Promise<PublishCaptureCandidate> {
    const rows = await this.captures.captureRows(compositionId, ({ definitions }) =>
      definitionDependencyKeys(this.kinds, definitions),
    );
    return this.buildCandidate(rows, (key) => this.presetSkins.findByKey(key));
  }

  async captureInTransaction(manager: EntityManager, compositionId: string): Promise<PublishCaptureCandidate> {
    const rows = await this.captures.captureRowsInTransaction(manager, compositionId, ({ definitions }) =>
      definitionDependencyKeys(this.kinds, definitions),
    );
    return this.buildCandidate(rows, (key) => this.presetSkins.findByKeyInTransaction(manager, key), manager);
  }

  private async buildCandidate(
    capturedRows: PublishCaptureRows,
    findPreset: (key: string) => Promise<PresetSkin | null>,
    manager?: EntityManager,
  ): Promise<PublishCaptureCandidate> {
    const rows = withoutRetiredComponents(capturedRows);
    const diagnostics: PublishCaptureCandidate["diagnostics"] = [];
    const pages = capturePages(rows, this.kinds, this.modules, diagnostics);
    const { flowBook, npcPages, populated, components, placements } = pages;
    const definitionsById = new Map(rows.definitions.map((definition) => [definition.id, definition]));
    const resources: CapturedResources = {
      definitionsByKey: new Map(rows.definitions.map((definition) => [definition.key, definition])),
      placementsByKey: new Map(placements.map((placement) => [placement.key, placement])),
      componentsByKey: new Map(components.map((component) => [component.key, component])),
    };
    const disabledExecutionUnits: PublishCaptureCandidate["disabledExecutionUnits"] = [];
    const capturedItems = captureItems(this.kinds, rows, definitionsById, diagnostics);
    const disabledComponentKeys = validateComponentDependencies(
      this.kinds,
      components,
      resources,
      diagnostics,
      disabledExecutionUnits,
    );
    const disabledDefinitionIds = validateDefinitionDependencies(this.kinds, rows.definitions, resources, diagnostics);
    const capturedPlacements = capturePlacements(
      this.kinds,
      placements,
      definitionsById,
      disabledDefinitionIds,
      resources,
      diagnostics,
      disabledExecutionUnits,
    );

    const npcPrograms = keptNpcPrograms(npcPages, populated, capturedPlacements);
    const capturedComponents = projectComponents(this.kinds, components, disabledComponentKeys);
    diagnostics.push(...npcOrientationConflictDiagnostics(capturedComponents, capturedPlacements, rows.definitions));
    const scenarioVersions = capturedScenarioVersions(rows);
    const presetIdentities = await resolvePresetIdentities(
      findPreset,
      capturedComponents,
      capturedPlacements,
      diagnostics,
    );

    if (flowBook && diagnostics.length === 0) {
      try {
        validateQuestReferences(
          withCompiledFlowQuests({
            sourceHash: "",
            flowBook,
            npcPrograms,
            composition: {
              storyNamespace: rows.composition.storyNamespace,
              components: capturedComponents,
              placements: capturedPlacements,
              scenarioVersions,
            },
            diagnostics: [],
            disabledExecutionUnits: [],
            publishable: true,
          }),
        );
      } catch (error) {
        if (!(error instanceof RuntimeCompilationError)) throw error;
        diagnostics.push(...attributeQuestFlowDiagnostics(flowBook, error.diagnostics));
      }
    }

    const contributions = await this.contributors.capture(rows.composition.serverId, manager, {
      sourceHash: "",
      ...(flowBook ? { flowBook } : {}),
      npcPrograms,
      composition: {
        storyNamespace: rows.composition.storyNamespace,
        components: capturedComponents,
        placements: capturedPlacements,
        scenarioVersions,
        items: capturedItems,
      },
      disabledExecutionUnits,
      diagnostics,
      publishable: diagnostics.length === 0,
    });
    diagnostics.push(...contributions.flatMap((entry) => entry.diagnostics ?? []));
    const sourceHash = hashJson(
      semanticProjection({
        flowBook,
        npcPrograms,
        storyNamespace: rows.composition.storyNamespace,
        capturedComponents,
        capturedItems,
        capturedPlacements,
        scenarioVersions,
        disabledExecutionUnits,
        presetIdentities,
        contributions,
      }),
    );

    return {
      sourceHash,
      publicationSlices: [{ scope: PUBLICATION_SCOPE.RESOURCE_PACK, sourceHash: resourcePackSourceHash(rows) }],
      ...(flowBook ? { flowBook } : {}),
      npcPrograms,
      contributedResources: contributions.flatMap((entry) => entry.resources),
      composition: {
        storyNamespace: rows.composition.storyNamespace,
        items: capturedItems,
        components: capturedComponents,
        placements: capturedPlacements,
        scenarioVersions,
      },
      disabledExecutionUnits,
      diagnostics,
      publishable: diagnostics.length === 0,
    };
  }
}

/** Retired singleton data and standalone Quest rows are not authoring inputs: Quest runtime resources come from the Flow Book. */
function withoutRetiredComponents(rows: PublishCaptureRows): PublishCaptureRows {
  return {
    ...rows,
    components: rows.components.filter((row) => row.key !== "server:global-flow" && row.kind !== CONTENT_KIND.QUEST),
  };
}

function capturePages(
  rows: PublishCaptureRows,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
  diagnostics: PublishCaptureCandidate["diagnostics"],
) {
  const flowCapture = captureFlowBook(rows.components, kinds);
  diagnostics.push(...flowCapture.diagnostics);
  const npcPages = captureNpcPages(flowCapture.npcPages, rows, kinds);
  diagnostics.push(...npcPages.diagnostics);
  const placePages = capturePlacePages(
    flowCapture.placePages,
    [...rows.placements, ...npcPages.placements],
    kinds,
    modules,
  );
  diagnostics.push(...placePages.diagnostics);
  const populated = withPopulationPages(
    [...rows.placements, ...npcPages.placements, ...placePages.placements],
    npcPages.populations,
    placePages.unplacedRegions,
  );
  diagnostics.push(...populated.diagnostics);
  const components: CaptureComponent[] = [...rows.components, ...npcPages.components];
  const placements: CapturePlacement[] = populated.placements;
  return { flowBook: flowCapture.flowBook, npcPages, populated, components, placements };
}

function captureItems(
  kinds: ContentKindRegistry,
  rows: PublishCaptureRows,
  definitionsById: Map<string, ContentDefinition>,
  diagnostics: PublishCaptureCandidate["diagnostics"],
): NonNullable<PublishCaptureCandidate["composition"]["items"]> {
  const capturedItems: NonNullable<PublishCaptureCandidate["composition"]["items"]> = [];
  for (const ref of rows.itemRefs) {
    const definition = definitionsById.get(ref.definitionId);
    const valid =
      definition &&
      definition.kind === "item" &&
      !definition.archivedAt &&
      definition.schemaVersion === kinds.get("item").schemaVersion &&
      validateContentDefinitionV2(definition.body).valid &&
      definition.body.id === definition.key;
    if (!valid) {
      const itemName = definition ? `"${definition.label}"` : ref.definitionId;
      diagnostics.push({
        code: "item.binding-invalid",
        path: "items",
        message: `The linked item ${itemName} is archived, missing or invalid. Restore it or remove it from the server.`,
      });
      continue;
    }
    capturedItems.push({
      kind: "item",
      key: definition.key,
      label: definition.label,
      schemaVersion: 2,
      body: definition.body,
      platformItemVersionId: definition.platformItemVersionId,
    });
  }
  capturedItems.sort((a, b) => a.key.localeCompare(b.key));
  return capturedItems;
}

function validateComponentDependencies(
  kinds: ContentKindRegistry,
  components: CaptureComponent[],
  resources: CapturedResources,
  diagnostics: PublishCaptureCandidate["diagnostics"],
  disabledExecutionUnits: PublishCaptureCandidate["disabledExecutionUnits"],
): Set<string> {
  const disabledComponentKeys = new Set<string>();
  for (const component of components) {
    const result = validateDependencies(kinds, componentOwner(component), component.body, resources);
    diagnostics.push(...result.diagnostics);
    if (result.invalid) {
      disabledComponentKeys.add(component.key);
      disabledExecutionUnits.push(disabledComponent(component, "component-dependency-invalid"));
    }
  }
  return disabledComponentKeys;
}

function validateDefinitionDependencies(
  kinds: ContentKindRegistry,
  definitions: ContentDefinition[],
  resources: CapturedResources,
  diagnostics: PublishCaptureCandidate["diagnostics"],
): Set<string> {
  const disabledDefinitionIds = new Set<string>();
  for (const definition of definitions) {
    const result = validateDependencies(kinds, definitionOwner(definition), definition.body, resources);
    diagnostics.push(...result.diagnostics);
    if (result.invalid) disabledDefinitionIds.add(definition.id);
  }
  return disabledDefinitionIds;
}

function capturePlacements(
  kinds: ContentKindRegistry,
  placements: CapturePlacement[],
  definitionsById: Map<string, ContentDefinition>,
  disabledDefinitionIds: Set<string>,
  resources: CapturedResources,
  diagnostics: PublishCaptureCandidate["diagnostics"],
  disabledExecutionUnits: PublishCaptureCandidate["disabledExecutionUnits"],
): PublishCaptureCandidate["composition"]["placements"] {
  const capturedPlacements: PublishCaptureCandidate["composition"]["placements"] = [];
  for (const placement of placements) {
    const definition = placement.definitionId ? definitionsById.get(placement.definitionId) : null;
    if (placement.definitionId && !definition) {
      diagnostics.push({
        code: "reference.missing",
        path: "definition",
        message: `The placement "${placement.label}" uses a Definition that does not exist.`,
        details: { owner: publicRef("placement", placement.kind, placement.key) },
      });
      disabledExecutionUnits.push(disabledPlacement(placement, "definition-missing"));
      continue;
    }
    if (definition?.archivedAt) {
      diagnostics.push({
        code: "reference.archived",
        path: "definition",
        message: `The placement "${placement.label}" uses "${definition.label}", which is archived.`,
        details: {
          owner: publicRef("placement", placement.kind, placement.key),
          target: publicRef("definition", definition.kind, definition.key),
        },
      });
      disabledExecutionUnits.push(disabledPlacement(placement, "definition-archived"));
      continue;
    }

    const placementResult = validateDependencies(kinds, placementOwner(placement), placement.body, resources);
    diagnostics.push(...placementResult.diagnostics);
    if (placementResult.invalid || (definition && disabledDefinitionIds.has(definition.id))) {
      disabledExecutionUnits.push(
        disabledPlacement(
          placement,
          placementResult.invalid ? "placement-dependency-invalid" : "definition-dependency-invalid",
        ),
      );
      continue;
    }

    capturedPlacements.push({
      kind: placement.kind,
      key: placement.key,
      label: placement.label,
      schemaVersion: placement.schemaVersion,
      body: placement.body,
      definitionKey: definition?.key ?? null,
    });
  }
  return capturedPlacements;
}

/** The NPCs and inhabitants standing on a captured placement, on a page with an interaction; a page nobody runs is left out. */
function keptNpcPrograms(
  npcPages: ReturnType<typeof capturePages>["npcPages"],
  populated: ReturnType<typeof capturePages>["populated"],
  capturedPlacements: PublishCaptureCandidate["composition"]["placements"],
) {
  const kept = new Set(capturedPlacements.map((placement) => placement.key));
  const runnable = new Set(npcPages.programs.map((program) => program.subjectNodeId));
  const owners = [...npcPages.owners, ...populated.owners].filter(
    (owner) => kept.has(owner.sourceKey) && runnable.has(owner.subjectNodeId),
  );
  return {
    programs: npcPages.programs.filter((program) =>
      owners.some((owner) => owner.subjectNodeId === program.subjectNodeId),
    ),
    owners,
  };
}

function projectComponents(kinds: ContentKindRegistry, components: CaptureComponent[], disabledKeys: Set<string>) {
  return components
    .filter((component) => !disabledKeys.has(component.key))
    .map((component) => {
      // Flow validation belongs to complete-Book capture and returns readiness, never an HTTP schema exception.
      const projected =
        component.kind === CONTENT_KIND.FLOW_BOOK || component.kind === CONTENT_KIND.FLOW_PAGE
          ? { schemaVersion: component.schemaVersion, body: component.body }
          : kinds.projectStored(component.kind, component.schemaVersion, component.body);
      return {
        kind: component.kind,
        key: component.key,
        label: component.label,
        schemaVersion: projected.schemaVersion,
        body: projected.body,
      };
    });
}

function capturedScenarioVersions(rows: PublishCaptureRows) {
  return rows.scenarioRefs
    .map((ref) => ({
      version: ref.scenarioVersion.version,
      contentHash: ref.scenarioVersion.contentHash,
      requiredCapabilities: ref.scenarioVersion.requiredCapabilities,
      manifest: ref.scenarioVersion.manifest,
    }))
    .sort((a, b) => a.contentHash.localeCompare(b.contentHash) || a.version.localeCompare(b.version));
}

async function resolvePresetIdentities(
  findPreset: (key: string) => Promise<PresetSkin | null>,
  capturedComponents: PublishCaptureCandidate["composition"]["components"],
  capturedPlacements: PublishCaptureCandidate["composition"]["placements"],
  diagnostics: PublishCaptureCandidate["diagnostics"],
): Promise<Array<{ key: string; sourceHash: string }>> {
  const presetKeys = [
    ...new Set([
      ...capturedComponents.flatMap((component) => presetKeysIn(component.body)),
      ...capturedPlacements.flatMap((placement) => presetKeysIn(placement.body)),
    ]),
  ].sort(compareCodeUnits);
  const presetIdentities: Array<{ key: string; sourceHash: string }> = [];
  for (const key of presetKeys) {
    const preset = await findPreset(key);
    if (!preset || !/^[a-f0-9]{64}$/.test(preset.sourceHash)) {
      diagnostics.push({
        code: "reference.preset-skin-missing",
        path: "skin",
        message: `The NPC preset skin "${key}" does not exist or is not valid.`,
        details: { presetKey: key },
      });
    } else {
      presetIdentities.push({ key, sourceHash: preset.sourceHash });
    }
  }
  return presetIdentities;
}

interface SemanticProjectionInput {
  flowBook: PublishCaptureCandidate["flowBook"];
  npcPrograms: NonNullable<PublishCaptureCandidate["npcPrograms"]>;
  storyNamespace: string | undefined;
  capturedComponents: PublishCaptureCandidate["composition"]["components"];
  capturedItems: NonNullable<PublishCaptureCandidate["composition"]["items"]>;
  capturedPlacements: PublishCaptureCandidate["composition"]["placements"];
  scenarioVersions: PublishCaptureCandidate["composition"]["scenarioVersions"];
  disabledExecutionUnits: PublishCaptureCandidate["disabledExecutionUnits"];
  presetIdentities: Array<{ key: string; sourceHash: string }>;
  contributions: Array<{ source: unknown }>;
}

function semanticProjection(input: SemanticProjectionInput) {
  const { flowBook, npcPrograms, capturedComponents } = input;
  return {
    ...(flowBook ? { flowBook } : {}),
    // The captured Flow Book leaves NPC pages out: what they run is hashed here, each page's flow
    // once, then who runs it. A page's label and node ids only name its diagnostics.
    ...(npcPrograms.programs.length
      ? {
          npcPrograms: {
            programs: npcPrograms.programs.map(({ subjectNodeId, pageId, flow }) => ({
              subjectNodeId,
              pageId,
              flow,
            })),
            owners: npcPrograms.owners,
          },
        }
      : {}),
    ...(capturedComponents.some((component) => component.kind === CONTENT_KIND.VARIABLE)
      ? { storyNamespace: input.storyNamespace }
      : {}),
    components: capturedComponents
      .filter((component) => component.kind !== CONTENT_KIND.FLOW_BOOK && component.kind !== CONTENT_KIND.FLOW_PAGE)
      .map((component) => ({
        kind: component.kind,
        key: component.key,
        schemaVersion: component.schemaVersion,
        body: component.body,
      })),
    items: input.capturedItems.map((item) => ({
      kind: item.kind,
      key: item.key,
      schemaVersion: item.schemaVersion,
      ...(item.platformItemVersionId ? { platformItemVersionId: item.platformItemVersionId } : {}),
      body: item.body,
    })),
    placements: input.capturedPlacements.map((placement) => ({
      kind: placement.kind,
      key: placement.key,
      schemaVersion: placement.schemaVersion,
      body: placement.body,
      definitionKey: placement.definitionKey,
    })),
    scenarioVersions: input.scenarioVersions.map((ref) => ({
      version: ref.version,
      contentHash: ref.contentHash,
    })),
    disabledExecutionUnits: input.disabledExecutionUnits.map((unit) => ({
      owner: unit.owner,
      kind: unit.kind,
      key: unit.key,
      reason: unit.reason,
    })),
    presetSkins: input.presetIdentities,
    serverModules: input.contributions.map((entry) => entry.source),
  };
}

function resourcePackSourceHash(rows: PublishCaptureRows): string {
  const resourcePack = rows.components.find(
    (component) => component.kind === CONTENT_KIND.RESOURCE_PACK && component.key === "server:resource-pack",
  );
  const resourcePackValue = resourcePack?.body.archive ?? null;
  return isServerResourcePackArchive(resourcePackValue) ? resourcePackValue.assetHash : hashJson(null);
}

function npcOrientationConflictDiagnostics(
  components: PublishCaptureCandidate["composition"]["components"],
  placements: PublishCaptureCandidate["composition"]["placements"],
  libraryDefinitions: ContentDefinition[] = [],
): AuthoringResourceDiagnostic[] {
  const definitions = new Map(
    components
      .filter((component) => component.kind === CONTENT_KIND.NPC)
      .map((component) => [component.key, component]),
  );
  for (const definition of libraryDefinitions) {
    if (definition.kind === CONTENT_KIND.NPC && !definitions.has(definition.key)) {
      definitions.set(definition.key, {
        kind: definition.kind,
        key: definition.key,
        label: definition.label,
        schemaVersion: definition.schemaVersion,
        body: definition.body,
      });
    }
  }
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const placement of placements) {
    if (placement.kind !== CONTENT_KIND.NPC || !hasExplicitNpcOrientation(placement.body)) continue;
    const body = placement.body;
    const definitionKey = placement.definitionKey ?? stringValue(body.definitionKey);
    if (!definitionKey) continue;
    const definition = definitions.get(definitionKey);
    const properties = recordValue(definition?.body.properties);
    const overrides = recordValue(body.overrides);
    const advanced = NPC_ADVANCED_ORIENTATION_KEYS.filter(
      (key) =>
        Object.prototype.hasOwnProperty.call(properties, key) || Object.prototype.hasOwnProperty.call(overrides, key),
    );
    if (advanced.length === 0) continue;
    diagnostics.push({
      code: "compile.npc.orientation-conflict",
      path: `placements.${placement.key}.orientation`,
      message: `The NPC placement "${placement.label}" sets yaw/pitch but also uses advanced orientation (${advanced.join(", ")}). Remove either the advanced setting or the placement's orientation before publishing.`,
      details: { placementKey: placement.key, definitionKey, advancedProperties: advanced },
    });
  }
  return diagnostics;
}

/** A projected page placement's orientation is its flat `yaw`/`pitch`, bounded by the page's rules. */
function hasExplicitNpcOrientation(body: Record<string, unknown>): boolean {
  return Object.prototype.hasOwnProperty.call(body, "yaw") || Object.prototype.hasOwnProperty.call(body, "pitch");
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

interface CapturedResources {
  definitionsByKey: Map<string, ContentDefinition>;
  placementsByKey: Map<string, CapturePlacement>;
  componentsByKey: Map<string, CaptureComponent>;
}

interface DependencyOwner {
  resource: "component" | "placement" | "definition";
  kind: string;
  key: string;
  label: string;
  scenarioId?: string | null;
}

function validateDependencies(
  kinds: ContentKindRegistry,
  owner: DependencyOwner,
  body: Record<string, unknown>,
  resources: CapturedResources,
): { diagnostics: AuthoringResourceDiagnostic[]; invalid: boolean } {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const dependency of kinds.extractDependencies(owner.kind, body)) {
    const diagnostic = validateDependency(owner, dependency, resources);
    if (diagnostic) diagnostics.push(diagnostic);
  }
  return { diagnostics, invalid: diagnostics.length > 0 };
}

function validateDependency(
  owner: DependencyOwner,
  dependency: ExtractedContentDependency,
  resources: CapturedResources,
): AuthoringResourceDiagnostic | null {
  const target = dependency.reference;
  if (dependency.scope === "same-scenario" && !owner.scenarioId && owner.resource !== "definition") {
    return {
      code: "reference.scope",
      path: dependency.path,
      message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses "${target.key}", but this reference can only exist in the Scenario.`,
      details: { owner: publicRef(owner.resource, owner.kind, owner.key), target },
    };
  }

  const resolved = resolveTarget(target, resources);
  if (!resolved) {
    return {
      code: "reference.missing",
      path: dependency.path,
      message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses the ${kindLabel(target.kind)} "${target.key}", which does not exist.`,
      details: { owner: publicRef(owner.resource, owner.kind, owner.key), target },
    };
  }
  if (resolved.kind !== dependency.target.kind) {
    return {
      code: "reference.kind",
      path: dependency.path,
      message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses "${target.key}", but it is not a ${kindLabel(dependency.target.kind)}.`,
      details: {
        owner: publicRef(owner.resource, owner.kind, owner.key),
        target,
        actualKind: resolved.kind,
      },
    };
  }
  if ("archivedAt" in resolved && resolved.archivedAt) {
    return {
      code: "reference.archived",
      path: dependency.path,
      message: `The ${resourceLabel(owner.resource)} "${owner.label}" uses "${resolved.label}", which is archived.`,
      details: { owner: publicRef(owner.resource, owner.kind, owner.key), target },
    };
  }
  return null;
}

function definitionDependencyKeys(kinds: ContentKindRegistry, definitions: ContentDefinition[]): Set<string> {
  const keys = new Set<string>();
  for (const definition of definitions) {
    for (const dependency of kinds.extractDependencies(definition.kind, definition.body)) {
      if (dependency.reference.resource === AUTHORED_RESOURCE.DEFINITION) {
        keys.add(dependency.reference.key);
      }
    }
  }
  return keys;
}

function resolveTarget(
  target: AuthoredReference,
  resources: CapturedResources,
): ContentDefinition | CapturePlacement | CaptureComponent | null {
  if (target.resource === AUTHORED_RESOURCE.DEFINITION) return resources.definitionsByKey.get(target.key) ?? null;
  if (target.resource === AUTHORED_RESOURCE.PLACEMENT) return resources.placementsByKey.get(target.key) ?? null;
  if (target.resource === AUTHORED_RESOURCE.COMPONENT) return resources.componentsByKey.get(target.key) ?? null;
  return null;
}

function componentOwner(component: CaptureComponent): DependencyOwner {
  return {
    resource: "component",
    kind: component.kind,
    key: component.key,
    label: component.label,
  };
}

function placementOwner(placement: CapturePlacement): DependencyOwner {
  return {
    resource: "placement",
    kind: placement.kind,
    key: placement.key,
    label: placement.label,
  };
}

function definitionOwner(definition: ContentDefinition): DependencyOwner {
  return {
    resource: "definition",
    kind: definition.kind,
    key: definition.key,
    label: definition.label,
  };
}

function disabledPlacement(
  placement: CapturePlacement,
  reason: string,
): PublishCaptureCandidate["disabledExecutionUnits"][number] {
  return {
    owner: "placement",
    kind: placement.kind,
    key: placement.key,
    label: placement.label,
    reason,
  };
}

function disabledComponent(
  component: CaptureComponent,
  reason: string,
): PublishCaptureCandidate["disabledExecutionUnits"][number] {
  return {
    owner: "component",
    kind: component.kind,
    key: component.key,
    label: component.label,
    reason,
  };
}

function publicRef(resource: "component" | "placement" | "definition", kind: string, key: string): AuthoredReference {
  return { resource, kind, key };
}

function resourceLabel(resource: string): string {
  if (resource === "definition") return "Definition";
  if (resource === "placement") return "Placement";
  return "Component";
}

function kindLabel(kind: string): string {
  if (kind === "world") return "World";
  if (kind === "npc") return "NPC";
  return kind;
}

function hashJson(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(value)))
    .digest("hex");
}

export function resourcePackArchive(candidate: PublishCaptureCandidate): ServerResourcePackArchive | null {
  const component = candidate.composition.components.find(
    (entry) => entry.kind === CONTENT_KIND.RESOURCE_PACK && entry.key === "server:resource-pack",
  );
  const value = component?.body.archive;
  return isServerResourcePackArchive(value) ? value : null;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort(compareCodeUnits)) out[key] = canonicalize(source[key]);
    return out;
  }
  return value;
}
