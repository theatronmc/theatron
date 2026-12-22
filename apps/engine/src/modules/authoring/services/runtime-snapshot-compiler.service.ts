import { assertCapturedExtensionGraphs } from "./runtime-compilation/extension-graphs.ts";
import { attributeQuestFlowDiagnostics, withCompiledFlowQuests } from "./quest-flow-compilation.ts";
import { Injectable } from "@nestjs/common";
import {
  CONTENT_KIND,
  finalizeRuntimeSnapshot,
  canonicalRuntimeSnapshotJson,
  RUNTIME_SNAPSHOT_MAX_BYTES,
  type PublishCaptureCandidate,
  type RuntimeAsset,
  type RuntimeResource,
  type RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError, RuntimeKindCompilerRegistry } from "./runtime-kind-compiler.registry.ts";
import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";
import { PresetSkinRepository } from "engine/modules/authoring/database/repositories/preset-skin.repository.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import {
  validateVariableEvolutionReferences,
  validateQuestReferences,
  withStoryIdentity,
  withQuestIdentity,
  validateVariableAliases,
} from "./runtime-compilation/story.ts";
import {
  resolveRegionParentReferences,
  resolveRegionPermissionRoles,
  labelRegionBehaviors,
  unavailableRegionBehaviorDiagnostics,
} from "./runtime-compilation/regions.ts";
import { validateRegionModuleIds, validatePopulationPatrols } from "./runtime-compilation/population.ts";
import { withoutScopedFlow } from "./runtime-compilation/scoped-flow-model.ts";
import { validateScopedFlows } from "./runtime-compilation/scoped-flow-validation.ts";
import { conversationResources } from "./runtime-compilation/conversations.ts";
import {
  runtimeKey,
  authoredResource,
  readScenarioRuntimeSnapshot,
  prefixScenarioResources,
  firstDuplicate,
  unknownCompilerDiagnostic,
  mergeAssets,
} from "./runtime-compilation/resources.ts";

@Injectable()
export class RuntimeSnapshotCompilerService {
  constructor(
    private readonly compilers: RuntimeKindCompilerRegistry,
    private readonly assets: AssetRepository,
    private readonly presetSkins: PresetSkinRepository,
    private readonly modules: ModuleRegistry,
  ) {}

  async compile(candidate: PublishCaptureCandidate): Promise<RuntimeSnapshotManifest> {
    if (!candidate.publishable || candidate.diagnostics.length > 0) {
      throw new RuntimeCompilationError(candidate.diagnostics);
    }

    candidate = withCompiledFlowQuests(candidate);
    let resources: RuntimeResource[] = [];
    const assetHashes: string[] = [];
    const assets: RuntimeAsset[] = [];
    const requiredCapabilities: string[] = [];

    try {
      assertCapturedExtensionGraphs(candidate);
      validateRegionModuleIds(candidate);
      validateVariableEvolutionReferences(candidate);
      validateQuestReferences(candidate);
      resources.push(...(candidate.contributedResources ?? []));
      requiredCapabilities.push(...(candidate.flowBook?.requiredCapabilities ?? []));
      validateScopedFlows(candidate);
      validatePopulationPatrols(candidate);
      resources.push(...conversationResources(candidate));
      for (const component of candidate.composition.components) {
        if (component.kind === CONTENT_KIND.RESOURCE_PACK) continue;
        if (component.key === "server:conversations") continue;
        const runtimeComponent =
          component.kind === CONTENT_KIND.SERVER_SETTINGS
            ? {
                ...component,
                body: withoutResourcePackAuthoring(component.body),
              }
            : component;
        const result = this.compilers.compile({
          runtimeKey: runtimeKey("direct", "component", component.key),
          resource: authoredResource("component", runtimeComponent),
        });
        const compiledResources = identifiedResources(
          component,
          result.resources,
          candidate.composition.storyNamespace,
        );
        resources.push(...(await this.resolvePresetSkins(compiledResources)));
        assetHashes.push(...result.assetHashes);
        requiredCapabilities.push(...result.requiredCapabilities);
      }

      for (const placement of candidate.composition.placements) {
        const placementBody = withoutScopedFlow(placement.body);
        const body = placement.definitionKey
          ? { ...placementBody, definitionKey: placement.definitionKey }
          : placementBody;
        const result = this.compilers.compile({
          runtimeKey: runtimeKey("direct", "placement", placement.key),
          resource: authoredResource("placement", { ...placement, body }),
        });
        resources.push(...(await this.resolvePresetSkins(result.resources)));
        assetHashes.push(...result.assetHashes);
        requiredCapabilities.push(...result.requiredCapabilities);
      }

      for (const scenarioVersion of candidate.composition.scenarioVersions) {
        const scenario = readScenarioRuntimeSnapshot(scenarioVersion);
        const origin = `scenario:${scenarioVersion.contentHash}:${scenarioVersion.version}`;
        resources.push(...prefixScenarioResources(scenario.resources, origin));
        assets.push(...scenario.assets);
        requiredCapabilities.push(...scenario.requiredCapabilities);
      }
      resources = resolveRegionParentReferences(resources);
      resources = resolveRegionPermissionRoles(resources);
      resources = labelRegionBehaviors(resources, this.modules);
      validateVariableAliases(resources);
      const compatibilityDiagnostics = unavailableRegionBehaviorDiagnostics(resources, this.modules);
      if (compatibilityDiagnostics.length > 0) throw new RuntimeCompilationError(compatibilityDiagnostics);
      const collision = firstDuplicate(resources.map((resource) => resource.key));
      if (collision) {
        throw new RuntimeCompilationError([
          {
            code: "compile.resource-key-collision",
            path: "resources",
            message: `The publication contains two runtime resources with the same key "${collision}".`,
            details: { key: collision },
          },
        ]);
      }
    } catch (error) {
      if (error instanceof RuntimeCompilationError)
        throw new RuntimeCompilationError(attributeQuestFlowDiagnostics(candidate.flowBook, error.diagnostics));
      throw new RuntimeCompilationError([unknownCompilerDiagnostic(error)]);
    }

    const draft = {
      resources,
      assets: mergeAssets([...assets, ...(await this.assetsFromHashes(assetHashes))]),
      requiredCapabilities,
    };
    let canonical: string;
    try {
      canonical = canonicalRuntimeSnapshotJson(draft);
    } catch {
      throw new RuntimeCompilationError([
        {
          code: "compile.snapshot-json",
          path: "resources",
          message: "The publication contains values the runtime format cannot represent.",
        },
      ]);
    }
    if (Buffer.byteLength(canonical, "utf8") > RUNTIME_SNAPSHOT_MAX_BYTES)
      throw new RuntimeCompilationError([
        {
          code: "compile.snapshot-size",
          path: "resources",
          message: "The publication exceeds the runtime's 16 MiB limit. Reduce the content before publishing.",
        },
      ]);
    return finalizeRuntimeSnapshot(draft);
  }

  private async assetsFromHashes(assetHashes: string[]): Promise<RuntimeAsset[]> {
    const hashes = [...new Set(assetHashes)].sort((a, b) => a.localeCompare(b));
    const rows = await this.assets.findByHashes(hashes);
    const byHash = new Map(rows.map((asset) => [asset.hash, asset]));
    return hashes.map((hash) => {
      const asset = byHash.get(hash);
      if (!asset) {
        throw new RuntimeCompilationError([
          {
            code: "compile.asset-missing",
            path: "assets",
            message: "A resource uses a file that is no longer available.",
            details: { hash },
          },
        ]);
      }
      return {
        hash,
        mediaType: asset.contentType,
        sizeBytes: Number(asset.sizeBytes),
      };
    });
  }

  private async resolvePresetSkins(resources: RuntimeResource[]): Promise<RuntimeResource[]> {
    const cache = new Map<string, Awaited<ReturnType<PresetSkinRepository["findByKey"]>>>();
    const resolveKey = async (key: string) => {
      if (!cache.has(key)) cache.set(key, await this.presetSkins.findByKey(key));
      const preset = cache.get(key);
      if (!preset) {
        throw new RuntimeCompilationError([
          {
            code: "compile.preset-skin-missing",
            path: "skinSource.presetKey",
            message: `The preset skin "${key}" no longer exists.`,
            details: { presetKey: key },
          },
        ]);
      }
      return preset;
    };

    const visit = async (value: unknown): Promise<unknown> => {
      if (Array.isArray(value)) return Promise.all(value.map(visit));
      if (!value || typeof value !== "object") return value;
      const source = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(source)) out[key] = await visit(child);

      const presetProperty = out["theatron:npc.skin.preset"];
      if (presetProperty && typeof presetProperty === "object") {
        const property = presetProperty as Record<string, unknown>;
        const propertyValue = property.value;
        const presetKey =
          propertyValue && typeof propertyValue === "object" ? (propertyValue as Record<string, unknown>).key : null;
        if (typeof presetKey === "string") {
          const preset = await resolveKey(presetKey);
          delete out["theatron:npc.skin.preset"];
          delete out["theatron:npc.skin.account"];
          out["theatron:npc.skin.signed-texture"] = {
            type: "object",
            value: {
              source: "preset",
              cacheKey: preset.sourceHash,
              model: preset.model,
              value: preset.textureValue,
              signature: preset.textureSignature,
            },
          };
        }
      }

      const skinSource = out.skinSource;
      if (skinSource && typeof skinSource === "object") {
        const authored = skinSource as Record<string, unknown>;
        if (authored.type === "preset" && typeof authored.presetKey === "string") {
          const preset = await resolveKey(authored.presetKey);
          delete out.skinSource;
          delete out.skin;
          out.compiledSkin = {
            source: "preset",
            cacheKey: preset.sourceHash,
            model: preset.model,
            textureValue: preset.textureValue,
            textureSignature: preset.textureSignature,
          };
        } else if (authored.type === "mojang-account" && typeof authored.username === "string") {
          out.skin = authored.username;
          delete out.skinSource;
        }
      }
      return out;
    };

    return Promise.all(
      resources.map(async (resource) => ({
        ...resource,
        body: (await visit(resource.body)) as Record<string, unknown>,
      })),
    );
  }
}

function identifiedResources(
  component: PublishCaptureCandidate["composition"]["components"][number],
  resources: RuntimeResource[],
  storyNamespace: string | undefined,
): RuntimeResource[] {
  if (component.kind === CONTENT_KIND.VARIABLE) return withStoryIdentity(resources, storyNamespace, component.key);
  if (component.kind === CONTENT_KIND.QUEST) return withQuestIdentity(resources, storyNamespace, component.key);
  if (component.kind !== CONTENT_KIND.EXTERNAL_VALUE) return resources;
  return resources.map((resource) => ({ ...resource, body: { ...resource.body, externalKey: component.key } }));
}

function withoutResourcePackAuthoring(body: Record<string, unknown>): Record<string, unknown> {
  const runtimeBody = { ...body };
  delete runtimeBody.resourcePackArchive;
  return runtimeBody;
}
