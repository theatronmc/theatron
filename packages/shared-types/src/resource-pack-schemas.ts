import { PRESENTATION_KEY_PATTERN } from "./item-presentation";
import { PLUGIN_EXACT_TARGET_NAMES } from "./plugin-targets";
/** JSON Schema documents exported for workers and non-TypeScript contract consumers. */
export const RUNTIME_CONTENT_ITEM_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://theatronmc.com/schemas/resource-pack/v1/content-item.json",
  type: "object",
  required: ["key", "kind", "schemaVersion", "body"],
  properties: {
    key: { $ref: "#/$defs/key" },
    kind: { const: "theatron:content.item" },
    schemaVersion: { const: 1 },
    assetHashes: { type: "array", maxItems: 65_536, uniqueItems: true, items: { $ref: "#/$defs/sha256" } },
    requiredCapabilities: {
      type: "array",
      maxItems: 128,
      uniqueItems: true,
      items: { type: "string", maxLength: 128 },
    },
    body: {
      type: "object",
      required: [
        "presentationInputHash",
        "presentation",
        "carrier",
        "dataComponents",
        "capabilities",
        "recipes",
        "mechanics",
        "persistentData",
      ],
      properties: {
        presentationInputHash: { $ref: "#/$defs/sha256" },
        definitionSha256: { $ref: "#/$defs/sha256" },
        interactions: {
          type: "array",
          maxItems: 32,
          description: "Admission policies only; binding IDs must also be unique within the Item.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "cooldownTicks", "consumeOne"],
            properties: {
              id: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$" },
              permission: { type: "string", pattern: "^[a-zA-Z0-9.*_-]{1,128}$" },
              cooldownTicks: { type: "integer", minimum: 0, maximum: 72_000 },
              consumeOne: { type: "boolean" },
            },
          },
        },
        presentation: {
          type: "object",
          required: ["key", "name"],
          properties: {
            key: { $ref: "#/$defs/presentationKey" },
            name: { type: "string", minLength: 1, maxLength: 256 },
            lore: { type: "array", maxItems: 64, items: { type: "string", maxLength: 1_024 } },
          },
        },
        carrier: {
          type: "object",
          required: ["material"],
          properties: { material: { $ref: "#/$defs/key" } },
        },
        dataComponents: { type: "object", maxProperties: 128 },
        capabilities: { type: "array", maxItems: 16 },
        recipes: { type: "array", maxItems: 32 },
        mechanics: { type: "array", maxItems: 32 },
        persistentData: { type: "array", maxItems: 128 },
      },
    },
  },
  $defs: {
    presentationKey: { type: "string", pattern: PRESENTATION_KEY_PATTERN },
    key: { type: "string", pattern: "^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$" },
    sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
  },
} as const;

export const RUNTIME_HUD_DEFINITION_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://theatronmc.com/schemas/resource-pack/v1/hud-definition.json",
  type: "object",
  required: ["key", "kind", "schemaVersion", "body"],
  properties: {
    key: { $ref: "#/$defs/key" },
    kind: { const: "theatron:hud.definition" },
    schemaVersion: { const: 1 },
    assetHashes: { type: "array", maxItems: 65_536, uniqueItems: true, items: { $ref: "#/$defs/sha256" } },
    body: {
      type: "object",
      required: ["presentationInputHash", "presentationKey", "fontKey", "glyphs", "layouts"],
      properties: {
        presentationInputHash: { $ref: "#/$defs/sha256" },
        presentationKey: { $ref: "#/$defs/key" },
        fontKey: { $ref: "#/$defs/key" },
        glyphs: { type: "array", maxItems: 256 },
        layouts: { type: "array", minItems: 1, maxItems: 64 },
      },
    },
  },
  $defs: RUNTIME_CONTENT_ITEM_SCHEMA.$defs,
} as const;

export const DEPLOYMENT_ENVELOPE_METADATA_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://theatronmc.com/schemas/resource-pack/v1/deployment-envelope-v2-metadata.json",
  type: "object",
  additionalProperties: false,
  required: [
    "formatVersion",
    "type",
    "tenantId",
    "serverId",
    "installationId",
    "acquiredDeploymentId",
    "runtimeSnapshotContentHash",
    "runtimeSnapshotSizeBytes",
    "exactTarget",
    "presentationInputHash",
    "resourcePack",
  ],
  properties: {
    formatVersion: { const: 2 },
    type: { const: "runtime-snapshot" },
    tenantId: { type: "string", minLength: 1, maxLength: 128 },
    serverId: { type: "string", minLength: 1, maxLength: 128 },
    installationId: { type: "string", minLength: 1, maxLength: 128 },
    acquiredDeploymentId: { type: "string", minLength: 1, maxLength: 128 },
    runtimeSnapshotContentHash: { $ref: "#/$defs/sha256" },
    runtimeSnapshotSizeBytes: { type: "integer", minimum: 1, maximum: 268_435_456 },
    exactTarget: { enum: [...PLUGIN_EXACT_TARGET_NAMES] },
    presentationInputHash: { $ref: "#/$defs/sha256" },
    resourcePack: {
      oneOf: [
        { type: "object", additionalProperties: false, required: ["type"], properties: { type: { const: "none" } } },
        {
          type: "object",
          additionalProperties: false,
          required: [
            "type",
            "uuid",
            "uri",
            "minecraftSha1",
            "artifactSha256",
            "sizeBytes",
            "required",
            "prompt",
            "packFormat",
            "presentationKeys",
          ],
          properties: {
            type: { const: "manifest" },
            uuid: { type: "string", format: "uuid" },
            uri: { type: "string", format: "uri", maxLength: 2_048 },
            minecraftSha1: { type: "string", pattern: "^[a-f0-9]{40}$" },
            artifactSha256: { $ref: "#/$defs/sha256" },
            sizeBytes: { type: "integer", minimum: 1, maximum: 134_217_728 },
            required: { type: "boolean" },
            prompt: { type: "string", maxLength: 256 },
            packFormat: { type: "integer", minimum: 1, maximum: 1_024 },
            presentationKeys: {
              type: "array",
              maxItems: 16_384,
              uniqueItems: true,
              items: { $ref: "#/$defs/presentationKey" },
            },
          },
        },
      ],
    },
  },
  $defs: RUNTIME_CONTENT_ITEM_SCHEMA.$defs,
} as const;
