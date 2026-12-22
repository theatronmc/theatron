import { ITEM_PRESENTATION_LIMITS } from "@apeyron-engineering/shared-types";
import { ItemModelPreflightService } from "./item-model-preflight.service.ts";
import { GesturePackInputService } from "./gesture-pack-input.service.ts";
import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  CONTENT_KIND,
  isServerResourcePackArchive,
  normalizePresentationPublication,
  type CapturedHudDefinition,
  type ContentTargetRegistries,
  type ModulePackContributionIdentity,
  type PublishCaptureCandidate,
  type ResourcePackExactTarget,
  type ResourcePackBuildInput,
  type ResourcePackSourceAsset,
  type ServerResourcePackArchive,
  type PluginModulePackContribution,
  RESOURCE_PACK_LIMITS,
} from "@apeyron-engineering/shared-types";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import { AssetRepository } from "../database/repositories/asset.repository.ts";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import type { ResourcePackPlan } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { validateResourcePackLaunchShape } from "./resource-pack-launch-policy.ts";

@Injectable()
export class ResourcePackInputService {
  constructor(
    private readonly assets: AssetRepository,
    private readonly models: ItemModelPreflightService,
    private readonly gestures: GesturePackInputService,
  ) {}

  async normalize(input: {
    candidate: PublishCaptureCandidate;
    exactTarget: ResourcePackExactTarget;
    hudDefinitions?: CapturedHudDefinition[];
    moduleContributions?: ModulePackContributionIdentity[];
    targetRegistries?: ContentTargetRegistries;
  }) {
    const basePacks = this.basePacks(input.candidate);
    const launchIssues = validateResourcePackLaunchShape(input);
    if (launchIssues.length > 0) {
      throw new RuntimeCompilationError(
        launchIssues.map((entry) => ({
          code: `resource-pack.${entry.code}`,
          path: entry.path,
          message: entry.message,
        })),
      );
    }
    const storyRows = (kind: string) =>
      new Map(
        input.candidate.composition.components
          .filter((component) => component.kind === kind)
          .map((component) => [component.key, component.body as { type?: unknown }]),
      );
    const result = await normalizePresentationPublication({
      storyCatalog: { variables: storyRows(CONTENT_KIND.VARIABLE), externals: storyRows(CONTENT_KIND.EXTERNAL_VALUE) },
      items: input.candidate.composition.items ?? [],
      hudDefinitions: input.hudDefinitions,
      exactTarget: input.exactTarget,
      moduleContributions: input.moduleContributions,
      targetRegistries: input.targetRegistries,
      basePacks,
    });
    if (!result.valid) {
      throw new RuntimeCompilationError(
        result.issues.map((entry) => ({
          code: `resource-pack.${entry.code}`,
          path: entry.path,
          message: entry.message,
        })),
      );
    }
    return result.value;
  }

  async createBuildInput(input: {
    candidate: PublishCaptureCandidate;
    exactTarget: ResourcePackExactTarget;
    modulePlanHash: string;
    contributions: PluginModulePackContribution[];
    bedrock?: boolean;
    compilerVersion: string;
    /** The tenant's Gesture (`GesturePackInputService.capture`): which clips depends on what it holds. */
    capturedGesture: NonNullable<ResourcePackBuildInput["gesture"]>;
    hudDefinitions?: CapturedHudDefinition[];
    targetRegistries?: ContentTargetRegistries;
  }): Promise<ResourcePackBuildInput> {
    const result = await this.buildMetadata(input);
    await this.models.validate(result);
    await this.gestures.retain(result.gesture);
    return result;
  }

  /** Build the first scoped slice without reading unrelated Working Draft presentation. */
  async createBasePackBuildInput(input: {
    archive: ServerResourcePackArchive | null;
    exactTarget: ResourcePackExactTarget;
    modulePlanHash: string;
    bedrock?: boolean;
    compilerVersion: string;
  }): Promise<ResourcePackBuildInput> {
    const assets = input.archive ? [await this.archiveAsset(input.archive)] : [];
    const buildInput: ResourcePackBuildInput = {
      contractVersion: 1,
      exactTarget: input.exactTarget,
      compilerVersion: input.compilerVersion,
      presentationInputHash: "0".repeat(64),
      modulePlanHash: input.modulePlanHash,
      requirement: input.archive ? "required" : "none",
      contentResources: [],
      hudResources: [],
      assets,
      contributions: [],
      ...(input.bedrock ? { bedrock: true } : {}),
    };
    return this.replacePresentationIdentity(buildInput);
  }

  /** Replace only the uploaded base layer in a previously accepted complete pack input. */
  async replaceBasePack(
    current: ResourcePackBuildInput,
    archive: ServerResourcePackArchive | null,
  ): Promise<ResourcePackBuildInput | null> {
    const assets = current.assets.filter((asset) => asset.kind !== "base-pack");
    if (archive) assets.push(await this.archiveAsset(archive));
    const next = await this.replacePresentationIdentity({ ...current, assets });
    return next.requirement === "none" ? null : next;
  }

  /**
   * The pack a resource-pack-only publication builds — shared by its review and its publish, so
   * both measure the same bytes (Sprint 148): the last accepted pack with its uploaded base layer
   * replaced, or, with none accepted yet, the base layer alone on the target `resolvePlan` finds.
   * `targetUnavailable` when a target is needed and none resolves.
   */
  async scopedBuildInput(input: {
    previous: ResourcePackBuildInput | null;
    previousTarget: ResourcePackExactTarget | null;
    hasBaseline: boolean;
    archive: ServerResourcePackArchive | null;
    compilerVersion: string;
    resolvePlan: () => Promise<Pick<ResourcePackPlan, "exactTarget" | "modulePlanHash" | "bedrock"> | null>;
  }): Promise<{
    buildInput: ResourcePackBuildInput | null;
    exactTarget: ResourcePackExactTarget | null;
    targetUnavailable: boolean;
  }> {
    const replaced = input.previous ? await this.replaceBasePack(input.previous, input.archive) : null;
    if (replaced || (!input.archive && input.hasBaseline)) {
      return { buildInput: replaced, exactTarget: input.previousTarget, targetUnavailable: false };
    }
    const plan = await input.resolvePlan();
    if (!plan) return { buildInput: null, exactTarget: null, targetUnavailable: true };
    const buildInput = input.archive
      ? await this.createBasePackBuildInput({
          archive: input.archive,
          exactTarget: plan.exactTarget,
          modulePlanHash: plan.modulePlanHash,
          bedrock: plan.bedrock,
          compilerVersion: input.compilerVersion,
        })
      : null;
    return { buildInput, exactTarget: plan.exactTarget, targetUnavailable: false };
  }

  /** Acceptance rechecks captured hashes and owned metadata without object-storage IO. */
  async matchesBinding(
    input: Parameters<ResourcePackInputService["createBuildInput"]>[0],
    expected: {
      exactTarget: ResourcePackExactTarget;
      presentationInputHash: string;
    },
  ): Promise<boolean> {
    const current = await this.buildMetadata(input);
    return (
      current.exactTarget === expected.exactTarget && current.presentationInputHash === expected.presentationInputHash
    );
  }

  private async buildMetadata(
    input: Parameters<ResourcePackInputService["createBuildInput"]>[0],
  ): Promise<ResourcePackBuildInput> {
    const normalized = await this.normalize({
      candidate: input.candidate,
      exactTarget: input.exactTarget,
      hudDefinitions: input.hudDefinitions,
      moduleContributions: input.contributions.map((contribution) => ({
        owner: contribution.moduleId,
        contractVersion: contribution.contractVersion,
        sha256: contribution.sha256,
      })),
      targetRegistries: input.targetRegistries,
    });
    // Every pack carries the Gesture clips the tenant may use, whatever skins its NPCs wear (ADR-0112).
    const gesture = input.capturedGesture;
    const presentationInputHash = createHash("sha256")
      .update(
        JSON.stringify({
          presentationInputHash: normalized.presentationInputHash,
          gesture: { compilerVersion: gesture.compilerVersion, sources: gesture.sources.map(({ sha256 }) => sha256) },
        }),
      )
      .digest("hex");
    const assetRows = await this.assets.findByHashes([
      ...new Set([
        ...normalized.assets.map((asset) => asset.assetHash),
        ...normalized.basePacks.map((pack) => pack.assetHash),
      ]),
    ]);
    const ownedByHash = new Map(assetRows.map((asset) => [asset.hash, asset]));
    const assets: ResourcePackSourceAsset[] = normalized.assets.map((asset) => {
      const owned = ownedByHash.get(asset.assetHash);
      if (!owned) {
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.asset-missing",
            path: asset.bindingId,
            message: "The resource's asset no longer belongs to this tenant.",
          },
        ]);
      }
      return {
        ownerKey: asset.ownerKey as `${string}:${string}`,
        bindingId: asset.bindingId,
        kind: asset.kind,
        sha256: asset.assetHash,
        sizeBytes: Number(owned.sizeBytes),
        mediaType: owned.contentType,
        sourceKey: owned.storageKey,
        ...(asset.slot ? { slot: asset.slot } : {}),
        ...(asset.forModel ? { forModel: asset.forModel } : {}),
      };
    });
    // Each variant model carries its own texture set, held to the same ceiling as the base model's (ADR-0138).
    const texturesPerModel = new Map<string, number>();
    for (const asset of assets) {
      if (asset.kind !== "texture") continue;
      const model = `${asset.ownerKey}/${asset.forModel ?? ""}`;
      texturesPerModel.set(model, (texturesPerModel.get(model) ?? 0) + 1);
    }
    for (const [model, count] of texturesPerModel) {
      if (count > ITEM_PRESENTATION_LIMITS.textures)
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.item-variant-textures",
            path: "items." + model.replace(/\/$/, ""),
            message: `A model binds at most ${ITEM_PRESENTATION_LIMITS.textures} textures, the variant models included.`,
          },
        ]);
    }
    for (const pack of normalized.basePacks) {
      const owned = ownedByHash.get(pack.assetHash);
      if (!owned) {
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.asset-missing",
            path: "resourcePackArchive",
            message: "The resource pack ZIP no longer belongs to this tenant.",
          },
        ]);
      }
      if (owned.contentType !== "application/zip") {
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.archive-format",
            path: "resourcePackArchive",
            message: "The base resource pack must be a valid ZIP archive.",
          },
        ]);
      }
      assets.push({
        ownerKey: pack.key,
        bindingId: "base-pack",
        kind: "base-pack",
        sha256: pack.assetHash,
        sizeBytes: Number(owned.sizeBytes),
        mediaType: owned.contentType,
        sourceKey: owned.storageKey,
      });
    }
    const nonPngTexture = assets.find((asset) => asset.kind === "texture" && asset.mediaType !== "image/png");
    if (nonPngTexture) {
      throw new RuntimeCompilationError([
        {
          code: "resource-pack.mvp-png-required",
          path: nonPngTexture.bindingId,
          message: "The first resource-pack release accepts PNG textures only.",
        },
      ]);
    }
    for (const asset of assets) {
      if (asset.kind === "texture" && asset.sizeBytes > ITEM_PRESENTATION_LIMITS.textureBytes)
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.item-texture-size",
            path: "items." + asset.ownerKey + ".assets." + asset.bindingId,
            message: `Item PNG textures must not exceed ${ITEM_PRESENTATION_LIMITS.textureBytes / 1024 / 1024} MiB.`,
          },
        ]);
      if (
        asset.kind === "model" &&
        (asset.mediaType !== "application/json" || asset.sizeBytes > ITEM_PRESENTATION_LIMITS.modelBytes)
      )
        throw new RuntimeCompilationError([
          {
            code: "resource-pack.item-model",
            path: "items." + asset.ownerKey + ".assets." + asset.bindingId,
            message: `Item models must be JSON of at most ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB.`,
          },
        ]);
    }
    const sourceSizes = new Map(assets.map((asset) => [asset.sha256, asset.sizeBytes]));
    for (const contribution of input.contributions) sourceSizes.set(contribution.sha256, contribution.size);
    for (const source of gesture.sources) sourceSizes.set(source.sha256, source.sizeBytes);
    const inputBytes = [...sourceSizes.values()].reduce((total, size) => total + size, 0);
    if (
      assets.some(
        (asset) =>
          !Number.isSafeInteger(asset.sizeBytes) ||
          asset.sizeBytes < 1 ||
          asset.sizeBytes > RESOURCE_PACK_LIMITS.assetBytes,
      ) ||
      input.contributions.some(
        (contribution) => contribution.size < 1 || contribution.size > RESOURCE_PACK_LIMITS.assetBytes,
      ) ||
      inputBytes > RESOURCE_PACK_LIMITS.aggregateInputBytes
    ) {
      throw new RuntimeCompilationError([
        {
          code: "resource-pack.input-size",
          path: "assets",
          message: "The resource pack assets exceed the compilation limits.",
        },
      ]);
    }
    return {
      contractVersion: 1,
      exactTarget: input.exactTarget,
      compilerVersion: input.compilerVersion,
      presentationInputHash,
      modulePlanHash: input.modulePlanHash,
      requirement: "required",
      contentResources: normalized.contentResources.map((resource) => ({
        ...resource,
        body: { ...resource.body, presentationInputHash },
      })),
      hudResources: normalized.hudResources.map((resource) => ({
        ...resource,
        body: { ...resource.body, presentationInputHash },
      })),
      assets,
      contributions: input.contributions.map((contribution) => ({
        owner: contribution.moduleId,
        contractVersion: 1,
        sha256: contribution.sha256,
        sizeBytes: contribution.size,
        sourceKey: contribution.key,
      })),
      ...(input.bedrock ? { bedrock: true } : {}),
      gesture,
    };
  }

  private async archiveAsset(archive: ServerResourcePackArchive): Promise<ResourcePackSourceAsset> {
    const owned = await this.assets.findByHash(archive.assetHash);
    if (!owned || owned.contentType !== "application/zip") {
      throw new RuntimeCompilationError([
        {
          code: "resource-pack.archive-format",
          path: "resourcePackArchive",
          message: "The base resource pack must be a valid ZIP archive.",
        },
      ]);
    }
    return {
      ownerKey: "theatron:server-resource-pack/base",
      bindingId: "base-pack",
      kind: "base-pack",
      sha256: owned.hash,
      sizeBytes: Number(owned.sizeBytes),
      mediaType: owned.contentType,
      sourceKey: owned.storageKey,
    };
  }

  private async replacePresentationIdentity(input: ResourcePackBuildInput): Promise<ResourcePackBuildInput> {
    const identity = canonicalJson({
      exactTarget: input.exactTarget,
      contentResources: input.contentResources.map((resource) => {
        const body: Record<string, unknown> = { ...resource.body };
        delete body.presentationInputHash;
        return { key: resource.key, body };
      }),
      hudResources: input.hudResources.map((resource) => {
        const body: Record<string, unknown> = { ...resource.body };
        delete body.presentationInputHash;
        return { key: resource.key, body };
      }),
      assets: input.assets.map((asset) => {
        const copy: Record<string, unknown> = { ...asset };
        delete copy.sourceKey;
        return copy;
      }),
      contributions: input.contributions.map((contribution) => {
        const copy: Record<string, unknown> = { ...contribution };
        delete copy.sourceKey;
        return copy;
      }),
      // A carried-over Gesture bundle is part of what the pack renders, so it stays in the identity.
      ...(input.gesture
        ? {
            gesture: {
              compilerVersion: input.gesture.compilerVersion,
              sources: input.gesture.sources.map(({ sha256 }) => sha256),
            },
          }
        : {}),
    });
    const hash = createHash("sha256").update(identity).digest("hex");
    return {
      ...input,
      presentationInputHash: hash,
      requirement:
        input.assets.length > 0 || input.hudResources.length > 0 || input.contributions.length > 0 || input.gesture
          ? "required"
          : input.contentResources.length > 0
            ? "optional"
            : "none",
      contentResources: input.contentResources.map((resource) => ({
        ...resource,
        body: { ...resource.body, presentationInputHash: hash },
      })),
      hudResources: input.hudResources.map((resource) => ({
        ...resource,
        body: { ...resource.body, presentationInputHash: hash },
      })),
    };
  }

  private basePacks(candidate: PublishCaptureCandidate) {
    const component = candidate.composition.components.find(
      (entry) => entry.kind === CONTENT_KIND.RESOURCE_PACK && entry.key === "server:resource-pack",
    );
    const value = component?.body.archive;
    if (value === undefined || value === null) return [];
    if (!isServerResourcePackArchive(value)) {
      throw new RuntimeCompilationError([
        {
          code: "resource-pack.archive-invalid",
          path: "server:resource-pack.archive",
          message: "The resource pack ZIP configuration is not valid.",
        },
      ]);
    }
    return [
      {
        key: "theatron:server-resource-pack/base" as const,
        assetHash: value.assetHash,
      },
    ];
  }
}
