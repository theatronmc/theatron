import type { StoryTextSegment } from "./story-text";
import type { RuntimeResource } from "./runtime-snapshot";
import { PLUGIN_EXACT_TARGET_NAMES, PLUGIN_EXACT_TARGETS } from "./plugin-targets";
import { BEDROCK_TRANSLATED_COMPONENTS } from "./bedrock-coverage";
import type { ItemInteractionBinding } from "./item-interactions";
import type { ItemPresentationVariant } from "./item-presentation-variants";

export const RESOURCE_PACK_CONTRACT_VERSION = 1 as const;
/**
 * Version of the Gesture clip-SET compilation (several bundles merged into one clip set). The
 * per-artifact rig/clip format stays `gesture-compiler-v1`; this names how a pack's set was built.
 */
export const GESTURE_SET_COMPILER_VERSION = "gesture-compiler-v2" as const;
// Part of the build identity: bump whenever compiler OUTPUT changes for identical input, or
// an already-built pack would be reused. A branch bumps it once: main's value plus one, however
// often its output changes before the merge. v4: Gesture skin textures moved under `textures/item/`
// so the default `blocks` atlas stitches them (2026-09-11 owner rehearsal). v6: every pack
// carries the whole Bundled Gesture Catalog compiled from one bundle per clip (ADR-0111). v8: the
// Bedrock Pack's hold animations and held-model size (Sprint 199).
export const RESOURCE_PACK_COMPILER_VERSION = "resource-pack-compiler-v8";
/** Every lane a pack may be compiled for: the plugin's exact targets (ADR-0134). */
export const RESOURCE_PACK_EXACT_TARGETS = PLUGIN_EXACT_TARGET_NAMES;
/** Pack format and protocol per lane, projected from the plugin target list. */
export const RESOURCE_PACK_TARGET_METADATA: Readonly<
  Record<ResourcePackExactTarget, { packFormat: number; protocol: number }>
> = Object.freeze(
  Object.fromEntries(
    PLUGIN_EXACT_TARGETS.map((target) => [target.name, { packFormat: target.packFormat, protocol: target.protocol }]),
  ) as Record<ResourcePackExactTarget, { packFormat: number; protocol: number }>,
);

export const RESOURCE_PACK_LIMITS = Object.freeze({
  definitions: 16_384,
  files: 65_536,
  assetBytes: 32 * 1024 * 1024,
  aggregateInputBytes: 256 * 1024 * 1024,
  zipOutputBytes: 128 * 1024 * 1024,
  compressionRatio: 100,
  nestingDepth: 32,
  runtimeJsonDepth: 8,
  runtimeJsonNodes: 2_048,
  contentBodyBytes: 256 * 1024,
  hudBodyBytes: 128 * 1024,
  diagnostics: 256,
  diagnosticCharacters: 512,
});

export type ResourcePackExactTarget = (typeof RESOURCE_PACK_EXACT_TARGETS)[number];
export type NamespacedResourceKey = `${string}:${string}`;
export type Sha256Hex = string;
export type MinecraftSha1Hex = string;

export interface RuntimeResourcePackNone {
  type: "none";
}

export interface RuntimeResourcePackManifest {
  type: "manifest";
  uuid: string;
  uri: string;
  minecraftSha1: MinecraftSha1Hex;
  artifactSha256: Sha256Hex;
  sizeBytes: number;
  required: boolean;
  prompt: string;
  packFormat: number;
  presentationKeys: NamespacedResourceKey[];
  /** The Bedrock Pack of the same build (ADR-0152); absent when Bedrock Support is off or the Bedrock Pack failed. */
  bedrock?: RuntimeBedrockPackManifest;
}

/** Bedrock manifest versions are three integers; the compiler derives them from the pack's content. */
export type BedrockPackVersion = [number, number, number];

export interface RuntimeBedrockPackManifest {
  uri: string;
  sha256: Sha256Hex;
  sizeBytes: number;
  uuid: string;
  version: BedrockPackVersion;
  mappingsUri: string;
  mappingsSha256: Sha256Hex;
  mappingsSizeBytes: number;
}

export type RuntimeResourcePackProjection = RuntimeResourcePackNone | RuntimeResourcePackManifest;

export type RuntimeContentComponent =
  | { type: "flag" }
  | { type: "boolean"; value: boolean }
  | { type: "integer"; value: number }
  | { type: "rich-text"; value: string | string[] }
  | { type: "namespaced-key"; value: NamespacedResourceKey }
  | { type: "object"; value: Record<string, unknown> }
  | { type: "list"; value: unknown[] };

export type RuntimeRecipeIngredient =
  | { type: "material"; material: NamespacedResourceKey; amount?: number }
  | { type: "content"; contentKey: NamespacedResourceKey; amount?: number }
  | { type: "tag"; tag: NamespacedResourceKey; amount?: number };

/** Present only when the recipe is gated; an absent permission crafts for any player. */
interface RuntimeRecipeCommon {
  key: NamespacedResourceKey;
  resultAmount: number;
  permission?: string;
}

export type RuntimeContentRecipe =
  | (RuntimeRecipeCommon & {
      type: "shaped";
      shape: string[];
      ingredients: Record<string, RuntimeRecipeIngredient>;
    })
  | (RuntimeRecipeCommon & {
      type: "shapeless";
      ingredients: RuntimeRecipeIngredient[];
    })
  | (RuntimeRecipeCommon & {
      type: "cooking";
      station: "furnace" | "blasting" | "smoking" | "campfire";
      ingredient: RuntimeRecipeIngredient;
      experience: number;
      cookingTime: number;
    })
  | (RuntimeRecipeCommon & {
      type: "stonecutting";
      ingredient: RuntimeRecipeIngredient;
    });

export interface RuntimeContentItemBody {
  /** Canonical authoring identity sealed by Engine; absent on older non-referenceable snapshots. */
  definitionSha256?: Sha256Hex;
  /** Graphs are separately compiled Extension resources; Content owns only admission policy. */
  interactions?: Omit<ItemInteractionBinding, "program" | "presetType" | "presetVersion">[];
  presentationInputHash: Sha256Hex;
  presentation: {
    key: NamespacedResourceKey;
    name: string;
    lore?: string[];
    /** Presentation Variants (ADR-0138): the compiler builds the carrier family's selector tree from them. */
    variants?: ItemPresentationVariant[];
  };
  carrier: { material: NamespacedResourceKey };
  dataComponents: Record<NamespacedResourceKey, RuntimeContentComponent>;
  capabilities: Array<{
    id: NamespacedResourceKey;
    version: number;
    config: Record<string, unknown>;
  }>;
  recipes: RuntimeContentRecipe[];
  /** Retired: a runtime refuses any legacy mechanic; the field stays on the wire and is always empty. */
  mechanics: never[];
  persistentData: Array<{
    key: NamespacedResourceKey;
    type:
      | "byte"
      | "short"
      | "integer"
      | "long"
      | "float"
      | "double"
      | "string"
      | "byte-array"
      | "integer-array"
      | "long-array"
      | "uuid";
    value: unknown;
  }>;
}

export type RuntimeContentItemResource = Omit<RuntimeResource, "kind" | "schemaVersion" | "body"> & {
  kind: "theatron:content.item";
  schemaVersion: typeof RESOURCE_PACK_CONTRACT_VERSION;
  body: RuntimeContentItemBody & Record<string, unknown>;
};

export interface RuntimeHudDefinitionBody {
  presentationInputHash: Sha256Hex;
  presentationKey: NamespacedResourceKey;
  fontKey: NamespacedResourceKey;
  glyphs: Array<{ key: NamespacedResourceKey; codepoint: number }>;
  layouts: Array<{
    key: NamespacedResourceKey;
    display: "actionbar" | "bossbar";
    template: string;
    glyphKeys: NamespacedResourceKey[];
    /** Compiled template, present when the layout prints a Story value (ADR-0137, `hud:story-text`). */
    segments?: StoryTextSegment[];
  }>;
}

export type RuntimeHudDefinitionResource = Omit<RuntimeResource, "kind" | "schemaVersion" | "body"> & {
  kind: "theatron:hud.definition";
  schemaVersion: typeof RESOURCE_PACK_CONTRACT_VERSION;
  body: RuntimeHudDefinitionBody & Record<string, unknown>;
};

export interface ResourcePackDiagnostic {
  code: string;
  path: string;
  message: string;
  owner?: string;
}

export interface ResourcePackNormalizedEntry {
  path: string;
  sha256: Sha256Hex;
  sizeBytes: number;
}

export const BEDROCK_ITEM_OUTCOMES = ["mapped", "mapped-with-differences", "skipped"] as const;
export type BedrockItemOutcome = (typeof BEDROCK_ITEM_OUTCOMES)[number];

/** What the Bedrock Pack holds of one Custom Item; the reasons name what it lacks or why it was left out. */
export interface ResourcePackBedrockItem {
  key: NamespacedResourceKey;
  outcome: BedrockItemOutcome;
  reasons: string[];
}

export interface ResourcePackBedrockPack {
  sha256: Sha256Hex;
  sizeBytes: number;
  uuid: string;
  version: BedrockPackVersion;
  mappingsSha256: Sha256Hex;
  mappingsSizeBytes: number;
}

/** Why a file of the uploaded Java pack did not reach the Bedrock Pack (Sprint 200). */
export const BEDROCK_CONVERSION_SKIP_REASONS = [
  "shader",
  "custom-gui",
  "non-default-font",
  "texture-only-model",
  "animated-item-texture",
  "unreadable",
  "other",
] as const;
export type BedrockConversionSkipReason = (typeof BEDROCK_CONVERSION_SKIP_REASONS)[number];

/** At most this many skipped files are listed; `skippedCount` counts them all. */
export const BEDROCK_CONVERSION_SKIPPED_LIST_LIMIT = 500;

/**
 * The server's uploaded Java pack as the lowest layer of the Bedrock Pack (ADR-0152 §8). A failed
 * conversion leaves the layer out, never the Bedrock Pack or the Java pack.
 */
export interface ResourcePackBedrockConversion {
  converted: { textures: number; sounds: number; glyphs: number; flipbooks: number };
  /** Sorted by path, at most `BEDROCK_CONVERSION_SKIPPED_LIST_LIMIT`. */
  skipped: Array<{ path: string; reason: BedrockConversionSkipReason }>;
  skippedCount: number;
  failure: string | null;
}

/**
 * The Bedrock half of a build with `bedrock: true`. A failed Bedrock Pack has no `pack` and a `failure`;
 * it never fails the Java pack (ADR-0152 §5). `conversion` is present when the build has an uploaded pack.
 */
export interface ResourcePackBedrockOutput {
  pack: ResourcePackBedrockPack | null;
  items: ResourcePackBedrockItem[];
  failure: string | null;
  conversion?: ResourcePackBedrockConversion;
}

/** What a build records of its Bedrock half; the pack itself is its Bedrock artifact. */
export type ResourcePackBedrockOutcome = Omit<ResourcePackBedrockOutput, "pack">;

export interface ResourcePackArtifact {
  contractVersion: typeof RESOURCE_PACK_CONTRACT_VERSION;
  exactTarget: ResourcePackExactTarget;
  compilerVersion: string;
  presentationInputHash: Sha256Hex;
  artifactSha256: Sha256Hex;
  minecraftSha1: MinecraftSha1Hex;
  uuid: string;
  sizeBytes: number;
  packFormat: number;
  protocolMin: number;
  protocolMax: number;
  entries: ResourcePackNormalizedEntry[];
  diagnostics: ResourcePackDiagnostic[];
  bedrock?: ResourcePackBedrockOutput;
}

export type ResourcePackBuildStatus = "pending" | "running" | "succeeded" | "failed" | "superseded";

export interface ResourcePackSourceAsset {
  ownerKey: NamespacedResourceKey;
  bindingId: string;
  kind: "texture" | "model" | "equipment" | "animation" | "hud" | "base-pack";
  sha256: Sha256Hex;
  sizeBytes: number;
  mediaType: string;
  sourceKey: string;
  logicalPath?: string;
  slot?: string;
  /** A texture of a Presentation Variant's model: the `bindingId` of that model asset. Absent on base-model textures. */
  forModel?: string;
}

export interface ResourcePackModuleContribution {
  owner: string;
  contractVersion: typeof RESOURCE_PACK_CONTRACT_VERSION;
  sha256: Sha256Hex;
  sizeBytes: number;
  sourceKey: string;
}

export interface ResourcePackBuildInput {
  contractVersion: typeof RESOURCE_PACK_CONTRACT_VERSION;
  exactTarget: ResourcePackExactTarget;
  compilerVersion: string;
  presentationInputHash: Sha256Hex;
  modulePlanHash: Sha256Hex;
  requirement: "none" | "optional" | "required";
  contentResources: RuntimeContentItemResource[];
  hudResources: RuntimeHudDefinitionResource[];
  assets: ResourcePackSourceAsset[];
  contributions: ResourcePackModuleContribution[];
  /** The server has Bedrock Support on: the build also produces a Bedrock Pack (ADR-0152). */
  bedrock?: boolean;
  gesture?: {
    compilerVersion: typeof GESTURE_SET_COMPILER_VERSION;
    /** One source bundle per Bundled Gesture Catalog clip, ordered by digest. */
    sources: Array<{ sha256: Sha256Hex; sizeBytes: number; sourceKey: string }>;
  };
}

/** The bytes a build reads: every distinct source once, as the build worker reads each digest once. */
export function resourcePackBuildInputBytes(input: ResourcePackBuildInput): number {
  const sizes = new Map<string, number>();
  for (const source of [...input.assets, ...input.contributions, ...(input.gesture?.sources ?? [])]) {
    sizes.set(source.sha256, source.sizeBytes);
  }
  return [...sizes.values()].reduce((total, size) => total + size, 0);
}

/** A pack size as tenants read it: binary megabytes to one decimal ("8.5"), written "MB" in copy. */
export function formatPackMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/**
 * What makes two builds the same build. `maxArtifactBytes` — the plan limit the built pack is
 * held to (Sprint 148) — is part of it when given, so a plan change never reuses a build, or its
 * failure, decided under another limit.
 */
export async function resourcePackBuildIdentity(
  input: ResourcePackBuildInput,
  options: { maxArtifactBytes?: number | null } = {},
): Promise<Sha256Hex> {
  const canonical = canonicalBuildIdentity(input);
  const subject =
    options.maxArtifactBytes === null || options.maxArtifactBytes === undefined
      ? canonical
      : { build: canonical, maxArtifactBytes: options.maxArtifactBytes };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(subject)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canonicalBuildIdentity(input: ResourcePackBuildInput): unknown {
  const withoutLocation = <T extends { sourceKey: string }>(entry: T) => {
    return Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "sourceKey")) as Omit<T, "sourceKey">;
  };
  const ordered = <T>(entries: T[]) =>
    [...entries].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return {
    contractVersion: input.contractVersion,
    exactTarget: input.exactTarget,
    compilerVersion: input.compilerVersion,
    presentationInputHash: input.presentationInputHash,
    modulePlanHash: input.modulePlanHash,
    requirement: input.requirement,
    assets: ordered(input.assets.map(withoutLocation)),
    contributions: ordered(input.contributions.map(withoutLocation)),
    ...(input.bedrock ? { bedrock: bedrockBuildIdentity(input) } : {}),
    ...(input.gesture
      ? {
          gesture: {
            compilerVersion: input.gesture.compilerVersion,
            sources: ordered(input.gesture.sources.map(withoutLocation)),
          },
        }
      : {}),
  };
}

/**
 * The presentation hash covers what a Java client renders; a Bedrock Item Mapping also carries the
 * gameplay components Geyser translates, so they join the identity of a Bedrock build.
 */
function bedrockBuildIdentity(input: ResourcePackBuildInput): unknown {
  return input.contentResources
    .map((resource) => ({
      key: resource.key,
      dataComponents: Object.fromEntries(
        BEDROCK_TRANSLATED_COMPONENTS.filter((component) => resource.body.dataComponents[component] !== undefined).map(
          (component) => [component, resource.body.dataComponents[component]],
        ),
      ),
    }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

/**
 * Wall-clock budgets of the managed resource-pack compiler's child processes. The engine's own
 * compile timeout must sit above their sum, so the compiler's precise, retryable timeout reports
 * first and the engine's only catches a hung compiler.
 */
export const RESOURCE_PACK_COMPILER_BUDGET_MS = Object.freeze({
  gesture: 20_000,
  central: 90_000,
});

/**
 * Memory given to the managed compiler's children. The central JVM's heap is capped, so a large
 * pack fails that one build with a retryable OutOfMemoryError instead of the kernel OOM-killing the
 * whole worker and every build running beside it.
 */
export const RESOURCE_PACK_COMPILER_MEMORY_MB = Object.freeze({
  centralHeap: 1024,
});

/**
 * The failure a resource-pack compiler writes to stderr on a non-zero exit. `transient` marks a
 * failure of the machinery (a timeout, a crash, an OS error), not of the pack: the same input may
 * compile on the next attempt, so the build is retried instead of failed for good.
 */
export interface ResourcePackCompilerFailureEnvelope {
  schemaVersion: 1;
  code: string;
  path: string;
  message: string;
  transient?: true;
}

/**
 * A well-formed envelope from compiler stderr, or null for anything else (a stack trace, noise).
 * The envelope is the whole output or its last line, so a JVM warning printed first is tolerated.
 */
export function decodeResourcePackCompilerFailure(detail: string): ResourcePackCompilerFailureEnvelope | null {
  const trimmed = detail.trim();
  return parseFailureEnvelope(trimmed) ?? parseFailureEnvelope(trimmed.slice(trimmed.lastIndexOf("\n") + 1));
}

function parseFailureEnvelope(detail: string): ResourcePackCompilerFailureEnvelope | null {
  try {
    const value = JSON.parse(detail) as Record<string, unknown>;
    if (
      value.schemaVersion !== 1 ||
      typeof value.code !== "string" ||
      typeof value.path !== "string" ||
      typeof value.message !== "string" ||
      value.code.length === 0 ||
      value.code.length > 96 ||
      value.path.length === 0 ||
      value.path.length > 512
    ) {
      return null;
    }
    return {
      schemaVersion: 1,
      code: value.code,
      path: value.path,
      message: value.message.slice(0, 512),
      ...(value.transient === true ? { transient: true as const } : {}),
    };
  } catch {
    return null;
  }
}
