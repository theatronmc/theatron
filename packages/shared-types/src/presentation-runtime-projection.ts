import { itemPresentationComponents } from "./item-presentation";
import type { CapturedAuthoringResource } from "./authoring";
import {
  normalizeContentPublication,
  type ContentTargetRegistries,
  type ContentPresentationAsset,
  type ResourcePackRequirement,
} from "./content-runtime-projection";
import {
  RESOURCE_PACK_LIMITS,
  type NamespacedResourceKey,
  type ResourcePackExactTarget,
  type RuntimeContentItemResource,
  type RuntimeHudDefinitionBody,
  type RuntimeHudDefinitionResource,
} from "./resource-pack-contract";
import { compileStoryTextTemplate, STORY_TEXT_CONTEXT, storyTextIssues, storyTextKeys, storyTextReadsStory, type StoryTextCatalog } from "./story-text";
import { HUD_STORY_TEXT_RUNTIME_CAPABILITY } from "./flow-capabilities";
import { canonicalJson } from "./runtime-snapshot";
import {
  validateRuntimeHudDefinitionResource,
  type ResourcePackContractIssue,
} from "./resource-pack-validation";

const SHA256 = /^[a-f0-9]{64}$/;

export interface CapturedHudDefinition {
  key: NamespacedResourceKey;
  presentationKey: NamespacedResourceKey;
  fontKey: NamespacedResourceKey;
  glyphs: Array<{ key: NamespacedResourceKey; codepoint: number }>;
  layouts: Array<{
    key: NamespacedResourceKey;
    display: "actionbar" | "bossbar";
    template: string;
    glyphKeys: NamespacedResourceKey[];
  }>;
  assetHashes: string[];
}

export interface ModulePackContributionIdentity {
  owner: string;
  contractVersion: number;
  sha256: string;
}

export interface CapturedBaseResourcePack {
  key: NamespacedResourceKey;
  assetHash: string;
}

export interface NormalizedPresentationPublication {
  exactTarget: ResourcePackExactTarget;
  presentationInputHash: string;
  requirement: ResourcePackRequirement;
  contentResources: RuntimeContentItemResource[];
  hudResources: RuntimeHudDefinitionResource[];
  assets: ContentPresentationAsset[];
  moduleContributions: ModulePackContributionIdentity[];
  basePacks: CapturedBaseResourcePack[];
  presentationKeys: string[];
}

export type PresentationPublicationResult =
  | { valid: true; value: NormalizedPresentationPublication; issues: [] }
  | { valid: false; issues: ResourcePackContractIssue[] };

/** Coordinates Content and HUD resources around one presentation identity. */
export async function normalizePresentationPublication(input: {
  items: CapturedAuthoringResource[];
  hudDefinitions?: CapturedHudDefinition[];
  exactTarget: ResourcePackExactTarget;
  moduleContributions?: ModulePackContributionIdentity[];
  basePacks?: CapturedBaseResourcePack[];
  targetRegistries?: ContentTargetRegistries;
  /** The published Story rows HUD layouts may print (ADR-0137): unknown keys and booleans are refused. */
  storyCatalog?: StoryTextCatalog;
}): Promise<PresentationPublicationResult> {
  const content = await normalizeContentPublication(
    input.items,
    input.exactTarget,
    input.targetRegistries,
  );
  if (!content.valid) return content;

  const issues: ResourcePackContractIssue[] = [];
  const hudDefinitions = [...(input.hudDefinitions ?? [])].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
  const contributions = [...(input.moduleContributions ?? [])].sort(
    (left, right) => left.owner.localeCompare(right.owner),
  );
  const basePacks = [...(input.basePacks ?? [])].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
  validateHudSources(hudDefinitions, issues, input.storyCatalog);
  validateContributions(contributions, issues);
  validateBasePacks(basePacks, issues);
  if (issues.length > 0) return { valid: false, issues };

  const presentationInputHash = await sha256(
    canonicalJson({
      contractVersion: 1,
      exactTarget: input.exactTarget,
      content: content.value.resources.map((resource) => ({
        key: resource.key,
        presentation: resource.body.presentation,
        carrier: resource.body.carrier,
        ...itemPresentationComponents(resource.body.dataComponents),
        assets: content.value.assets
          .filter((asset) => asset.ownerKey === resource.key)
          .map((asset) => ({
            ownerKey: asset.ownerKey,
            bindingId: asset.bindingId,
            kind: asset.kind,
            assetHash: asset.assetHash,
            ...(asset.slot ? { slot: asset.slot } : {}),
            ...(asset.forModel ? { forModel: asset.forModel } : {}),
          })),
      })),
      hud: hudDefinitions,
      basePacks,
      moduleContributions: contributions,
    }),
  );
  const contentResources = content.value.resources.map((resource) => ({
    ...resource,
    body: { ...resource.body, presentationInputHash },
  }));
  const hudResources: RuntimeHudDefinitionResource[] = hudDefinitions.map(
    (definition) => ({
      key: definition.key,
      kind: "theatron:hud.definition",
      schemaVersion: 1,
      body: {
        presentationInputHash,
        presentationKey: definition.presentationKey,
        fontKey: definition.fontKey,
        glyphs: definition.glyphs,
        layouts: definition.layouts.map(compileHudLayout),
      },
      requiredCapabilities: definition.layouts.some((layout) => storyTextKeys(layout.template).variableKeys.length + storyTextKeys(layout.template).externalKeys.length > 0)
        ? ["hud", HUD_STORY_TEXT_RUNTIME_CAPABILITY] : ["hud"],
      assetHashes: [...new Set(definition.assetHashes)].sort(),
    }),
  );
  for (const [index, resource] of hudResources.entries()) {
    const validation = validateRuntimeHudDefinitionResource(resource);
    if (!validation.valid)
      issues.push(
        ...validation.issues.map((entry) => ({
          ...entry,
          path: `hudDefinitions.${index}.${entry.path}`,
        })),
      );
  }
  if (issues.length > 0) return { valid: false, issues };

  const presentationKeys = [
    ...new Set([
      ...content.value.presentationKeys,
      ...hudDefinitions.flatMap((definition) => [
        definition.presentationKey,
        definition.fontKey,
        ...definition.glyphs.map((glyph) => glyph.key),
      ]),
      ...basePacks.map((pack) => pack.key),
    ]),
  ].sort();
  return {
    valid: true,
    issues: [],
    value: {
      exactTarget: input.exactTarget,
      presentationInputHash,
      requirement:
        hudResources.length > 0 || basePacks.length > 0
          ? "required"
          : contentResources.length > 0
            ? "optional"
            : "none",
      contentResources,
      hudResources,
      assets: content.value.assets,
      moduleContributions: contributions,
      basePacks,
      presentationKeys,
    },
  };
}

function validateBasePacks(
  packs: CapturedBaseResourcePack[],
  issues: ResourcePackContractIssue[],
): void {
  if (packs.length > 1) {
    issues.push(
      issue("basePacks", "limit", "Only one base resource pack is supported."),
    );
  }
  for (const [index, pack] of packs.entries()) {
    const path = `basePacks.${index}`;
    if (pack.key !== "theatron:server-resource-pack/base") {
      issues.push(
        issue(`${path}.key`, "binding", "Base resource-pack key is invalid."),
      );
    }
    if (!SHA256.test(pack.assetHash)) {
      issues.push(
        issue(
          `${path}.assetHash`,
          "hash",
          "Base resource pack must carry an immutable SHA-256 identity.",
        ),
      );
    }
  }
}

function validateHudSources(
  definitions: CapturedHudDefinition[],
  issues: ResourcePackContractIssue[],
  storyCatalog?: StoryTextCatalog,
): void {
  if (definitions.length > 256) {
    issues.push(
      issue("hudDefinitions", "limit", "HUD definition limit exceeded."),
    );
  }
  const keys = new Set<string>();
  for (const [index, definition] of definitions.entries()) {
    const path = `hudDefinitions.${index}`;
    if (storyCatalog) definition.layouts.forEach((layout, layoutIndex) => {
      for (const found of storyTextIssues(layout.template, STORY_TEXT_CONTEXT.hud, storyCatalog)) {
        if (found.code.endsWith("-missing") || found.code === "story-text.boolean-unsupported") {
          issues.push(issue(`${path}.layouts.${layoutIndex}.template`, found.code, found.message));
        }
      }
    });
    if (keys.has(definition.key))
      issues.push(issue(`${path}.key`, "duplicate", "HUD key is duplicated."));
    keys.add(definition.key);
    for (const [assetIndex, hash] of definition.assetHashes.entries()) {
      if (!SHA256.test(hash))
        issues.push(
          issue(
            `${path}.assetHashes.${assetIndex}`,
            "hash",
            "HUD assets must carry an immutable SHA-256 identity.",
          ),
        );
    }
    if (
      new TextEncoder().encode(canonicalJson(definition)).byteLength >
      RESOURCE_PACK_LIMITS.hudBodyBytes
    ) {
      issues.push(
        issue(path, "size", "HUD definition exceeds its byte limit."),
      );
    }
  }
}

function validateContributions(
  contributions: ModulePackContributionIdentity[],
  issues: ResourcePackContractIssue[],
): void {
  const owners = new Set<string>();
  for (const [index, contribution] of contributions.entries()) {
    const path = `moduleContributions.${index}`;
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(contribution.owner)) {
      issues.push(
        issue(`${path}.owner`, "format", "Contribution owner is invalid."),
      );
    }
    if (owners.has(contribution.owner))
      issues.push(
        issue(
          `${path}.owner`,
          "duplicate",
          "Contribution owner is duplicated.",
        ),
      );
    owners.add(contribution.owner);
    if (contribution.contractVersion !== 1)
      issues.push(
        issue(
          `${path}.contractVersion`,
          "version",
          "Contribution contract is unsupported.",
        ),
      );
    if (!SHA256.test(contribution.sha256))
      issues.push(
        issue(`${path}.sha256`, "hash", "Contribution hash is invalid."),
      );
  }
}

function issue(
  path: string,
  code: string,
  message: string,
): ResourcePackContractIssue {
  return { path, code, message };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * A layout that prints a Story value carries its compiled segments; one without keeps its exact
 * published shape, so older HUD modules and existing packs are unchanged (ADR-0137 §8).
 */
function compileHudLayout(layout: CapturedHudDefinition["layouts"][number]): RuntimeHudDefinitionBody["layouts"][number] {
  if (storyTextIssues(layout.template, STORY_TEXT_CONTEXT.hud).length > 0) return layout;
  const template = compileStoryTextTemplate(layout.template, STORY_TEXT_CONTEXT.hud);
  return storyTextReadsStory(template) ? { ...layout, segments: template.segments } : layout;
}
