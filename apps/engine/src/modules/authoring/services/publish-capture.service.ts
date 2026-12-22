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
  type ContentKind,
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
    rows: PublishCaptureRows,
    findPreset: (key: string) => Promise<PresetSkin | null>,
    manager?: EntityManager,
  ): Promise<PublishCaptureCandidate> {
    // Retired singleton data and standalone Quest rows are not authoring inputs.
    // Quest runtime resources are emitted only from the canonical Flow Book below.
    rows = {
      ...rows,
      components: rows.components.filter((row) => row.key !== "server:global-flow" && row.kind !== CONTENT_KIND.QUEST),
    };
    const diagnostics: PublishCaptureCandidate["diagnostics"] = [];
    const flowCapture = captureFlowBook(rows.components, this.kinds);
    const { flowBook } = flowCapture;
    diagnostics.push(...flowCapture.diagnostics);
    // NPC pages join the stored rows here, so every check below sees both (Sprint 154b).
    const npcPages = captureNpcPages(flowCapture.npcPages, rows, this.kinds);
    diagnostics.push(...npcPages.diagnostics);
    // Place pages join them after the NPC pages, whose placements share their row keys (Sprint 155b).
    const placePages = capturePlacePages(
      flowCapture.placePages,
      [...rows.placements, ...npcPages.placements],
      this.kinds,
      this.modules,
    );
    diagnostics.push(...placePages.diagnostics);
    // Population pages write onto their Regions (Sprint 154e-3), a page's Region as a stored one; one
    // bound to an area-less Region waits for its area (Sprint 155c).
    const populated = withPopulationPages(
      [...rows.placements, ...npcPages.placements, ...placePages.placements],
      npcPages.populations,
      placePages.unplacedRegions,
    );
    diagnostics.push(...populated.diagnostics);
    const components: CaptureComponent[] = [...rows.components, ...npcPages.components];
    const placements: CapturePlacement[] = populated.placements;
    const definitionsById = new Map(rows.definitions.map((definition) => [definition.id, definition]));
    const definitionsByKey = new Map(rows.definitions.map((definition) => [definition.key, definition]));
    const componentsByKey = new Map(components.map((component) => [component.key, component]));
    const placementsByKey = new Map(placements.map((placement) => [placement.key, placement]));
    const disabledExecutionUnits: PublishCaptureCandidate["disabledExecutionUnits"] = [];
    const disabledComponentKeys = new Set<string>();
    const disabledDefinitionIds = new Set<string>();
    const capturedItems: NonNullable<PublishCaptureCandidate["composition"]["items"]> = [];
    for (const ref of rows.itemRefs) {
      const definition = definitionsById.get(ref.definitionId);
      const valid =
        definition &&
        definition.kind === "item" &&
        !definition.archivedAt &&
        definition.schemaVersion === this.kinds.get("item").schemaVersion &&
        validateContentDefinitionV2(definition.body).valid &&
        definition.body.id === definition.key;
      if (!valid) {
        diagnostics.push({
          code: "item.binding-invalid",
          path: "items",
          message: `The linked item ${definition ? `"${definition.label}"` : ref.definitionId} is archived, missing or invalid. Restore it or remove it from the server.`,
        });
        continue;
      }
      // An Official Copy carries its pinned version (Sprint 183): the predicate behind `itemCommandsAllowed` at publication.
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

    for (const component of components) {
      const result = validateDependencies(this.kinds, componentOwner(component), component.body, {
        definitionsByKey,
        placementsByKey,
        componentsByKey,
      });
      diagnostics.push(...result.diagnostics);
      if (result.invalid) {
        disabledComponentKeys.add(component.key);
        disabledExecutionUnits.push(disabledComponent(component, "component-dependency-invalid"));
      }
    }

    for (const definition of rows.definitions) {
      const result = validateDependencies(this.kinds, definitionOwner(definition), definition.body, {
        definitionsByKey,
        placementsByKey,
        componentsByKey,
      });
      diagnostics.push(...result.diagnostics);
      if (result.invalid) disabledDefinitionIds.add(definition.id);
    }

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

      const placementResult = validateDependencies(this.kinds, placementOwner(placement), placement.body, {
        definitionsByKey,
        placementsByKey,
        componentsByKey,
      });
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

    // What NPC pages run and who runs it (Sprint 154e-3c): the NPCs and inhabitants standing on a
    // placement capture keeps, on a page with an interaction; a page nobody runs is left out.
    const kept = new Set(capturedPlacements.map((placement) => placement.key));
    const runnable = new Set(npcPages.programs.map((program) => program.subjectNodeId));
    const owners = [...npcPages.owners, ...populated.owners].filter(
      (owner) => kept.has(owner.sourceKey) && runnable.has(owner.subjectNodeId),
    );
    const npcPrograms = {
      programs: npcPages.programs.filter((program) =>
        owners.some((owner) => owner.subjectNodeId === program.subjectNodeId),
      ),
      owners,
    };

    const capturedComponents = components
      .filter((component) => !disabledComponentKeys.has(component.key))
      .map((component) => {
        // Flow validation belongs to complete-Book capture and returns readiness, never an HTTP schema exception.
        const projected =
          component.kind === CONTENT_KIND.FLOW_BOOK || component.kind === CONTENT_KIND.FLOW_PAGE
            ? { schemaVersion: component.schemaVersion, body: component.body }
            : this.kinds.projectStored(component.kind, component.schemaVersion, component.body);
        return {
          kind: component.kind,
          key: component.key,
          label: component.label,
          schemaVersion: projected.schemaVersion,
          body: projected.body,
        };
      });
    diagnostics.push(...npcOrientationConflictDiagnostics(capturedComponents, capturedPlacements, rows.definitions));
    const scenarioVersions = rows.scenarioRefs
      .map((ref) => ({
        version: ref.scenarioVersion.version,
        contentHash: ref.scenarioVersion.contentHash,
        requiredCapabilities: ref.scenarioVersion.requiredCapabilities,
        manifest: ref.scenarioVersion.manifest,
      }))
      .sort((a, b) => a.contentHash.localeCompare(b.contentHash) || a.version.localeCompare(b.version));

    const presetKeys = [
      ...new Set([
        ...capturedComponents.flatMap((component) => presetKeysIn(component.body)),
        ...capturedPlacements.flatMap((placement) => presetKeysIn(placement.body)),
      ]),
    ].sort();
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
    const semanticProjection = {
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
        ? { storyNamespace: rows.composition.storyNamespace }
        : {}),
      components: capturedComponents
        .filter((component) => component.kind !== CONTENT_KIND.FLOW_BOOK && component.kind !== CONTENT_KIND.FLOW_PAGE)
        .map((component) => ({
          kind: component.kind,
          key: component.key,
          schemaVersion: component.schemaVersion,
          body: component.body,
        })),
      items: capturedItems.map((item) => ({
        kind: item.kind,
        key: item.key,
        schemaVersion: item.schemaVersion,
        ...(item.platformItemVersionId ? { platformItemVersionId: item.platformItemVersionId } : {}),
        body: item.body,
      })),
      placements: capturedPlacements.map((placement) => ({
        kind: placement.kind,
        key: placement.key,
        schemaVersion: placement.schemaVersion,
        body: placement.body,
        definitionKey: placement.definitionKey,
      })),
      scenarioVersions: scenarioVersions.map((ref) => ({
        version: ref.version,
        contentHash: ref.contentHash,
      })),
      disabledExecutionUnits: disabledExecutionUnits.map((unit) => ({
        owner: unit.owner,
        kind: unit.kind,
        key: unit.key,
        reason: unit.reason,
      })),
      presetSkins: presetIdentities,
      serverModules: contributions.map((entry) => entry.source),
    };

    const sourceHash = hashJson(semanticProjection);
    const resourcePack = rows.components.find(
      (component) => component.kind === CONTENT_KIND.RESOURCE_PACK && component.key === "server:resource-pack",
    );
    const resourcePackValue = resourcePack?.body.archive ?? null;
    const resourcePackSourceHash = isServerResourcePackArchive(resourcePackValue)
      ? resourcePackValue.assetHash
      : hashJson(null);

    return {
      sourceHash,
      publicationSlices: [{ scope: PUBLICATION_SCOPE.RESOURCE_PACK, sourceHash: resourcePackSourceHash }],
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

/** A projected page placement's orientation is its flat `yaw`/`pitch`, bounded by the page's rules (Sprint 154d). */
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
  kind: ContentKind;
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

function publicRef(
  resource: "component" | "placement" | "definition",
  kind: ContentKind,
  key: string,
): AuthoredReference {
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
    for (const key of Object.keys(source).sort()) out[key] = canonicalize(source[key]);
    return out;
  }
  return value;
}
