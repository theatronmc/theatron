import { z } from "zod";
import {
  SERVER_GAME_MODES,
  MAP_RENDER_CAPABILITIES,
  MAP_RENDER_JOB_STATES,
  MAP_RENDERING_POLICIES,
  MAP_RENDERING_POLICY_CAPABILITIES,
  MAP_TILE_COVERAGES,
  MAP_VIEW_AVAILABILITIES,
  PROVIDER_CAPABILITY_IDS,
  PROVIDER_RESOLUTION_STATES,
  WORLD_LIFECYCLES,
  type LinkHeartbeat,
  type LinkHello,
  type DeploymentAck,
  type DiagnosticsBackupsList,
  type DiagnosticsChangeOutcome,
  type DiagnosticsChangePreview,
  type DiagnosticsChangeResult,
  type DiagnosticsFileContent,
  type DiagnosticsFilesPage,
  type DiagnosticsLogSnapshot,
  type DiagnosticsUnavailable,
  type MapManifest,
  type MapTile,
  type MapViewportComplete,
  type MapViewportRejected,
  type MapViewportStart,
  type MapViewportTileChunk,
  type MapRenderResult,
  type NpcPositions,
  type PlayerInventory,
  type PlayerModerateResult,
  STORY_VARIABLES_RESET_ERRORS,
  type StoryVariablesResetResult,
  type PlayerPositions,
  type PlaceholderSuggestionsPage,
  type PlaceholderSuggestionsUnavailable,
  type PermissionProviderStatusReport,
  type RegionCatalogSnapshot,
  normalizeRegionPolicy,
  type RegionCatalogUnavailable,
  type RegionCatalogNotModified,
  type WorldCatalog,
} from "@apeyron-engineering/shared-types";

export interface InboundGatewayFrame {
  v: number;
  id: string;
  type: string;
  ts: string;
  payload: unknown;
}

const finiteNumber = z.number().finite();
const nonNegativeInteger = z.number().int().nonnegative();
const completeDigest = /\b[a-f0-9]{64}\b/i;
const privateProviderKey = /\bprovider\/[-A-Za-z0-9._~!$&'()*+,;=:@%/]+/i;

const providerHealthSchema = z.object({
  capability: z.enum(PROVIDER_CAPABILITY_IDS),
  state: z.enum(PROVIDER_RESOLUTION_STATES),
  selectedPlugin: z.string().min(1).max(128).optional(),
  reportedVersion: z.string().min(1).max(64).optional(),
  fingerprint: z
    .string()
    .regex(/^[a-f0-9]{12}$/)
    .optional(),
  probedAt: z.string().datetime(),
  recommendedPlugin: z.string().min(1).max(128),
  recommendedVersion: z.string().min(1).max(64),
  affectedModules: z.array(z.string().min(1).max(128)).max(32).optional(),
  reason: z
    .string()
    .min(1)
    .max(500)
    .refine(
      (value) => !completeDigest.test(value) && !privateProviderKey.test(value),
      "provider reason contains private artifact evidence",
    )
    .optional(),
});

const frameSchema: z.ZodType<InboundGatewayFrame> = z.object({
  v: z.number().int(),
  id: z.string().min(1),
  type: z.string().min(1),
  ts: z.string().min(1),
  payload: z.custom<unknown>((value) => value !== undefined, "Required"),
});

/**
 * The `bedrock` module's live status (ADR-0147, `BedrockRuntimeStatus`). Bounded like `providers`:
 * a heartbeat field, never a plan input, and never allowed to grow without limit.
 */
const bedrockRuntimeStatusSchema = z.object({
  state: z.enum(["active", "restart-pending", "degraded"]),
  setId: z.string().uuid().optional(),
  reason: z
    .string()
    .min(1)
    .max(500)
    .refine(
      (value) => !completeDigest.test(value) && !privateProviderKey.test(value),
      "bedrock reason contains private artifact evidence",
    )
    .optional(),
  geyserEnabled: z.boolean(),
  floodgateEnabled: z.boolean(),
  listeningPort: z.number().int().min(1).max(65_535).optional(),
  bedrockVersions: z.array(z.string().min(1).max(32)).max(64).optional(),
  javaVersion: z.string().min(1).max(32).optional(),
  origins: z
    .object({
      geyser: z.enum(["installed", "adopted"]).optional(),
      floodgate: z.enum(["installed", "adopted"]).optional(),
      viaversion: z.enum(["installed", "adopted"]).optional(),
      viabackwards: z.enum(["installed", "adopted"]).optional(),
    })
    .strict()
    .optional(),
  customItems: z
    .object({
      restartPending: z.boolean(),
      problems: z.array(z.string().min(1).max(300)).max(16),
    })
    .strict()
    .optional(),
});

const moduleHealthSchema = z.object({
  planHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  desired: nonNegativeInteger,
  loaded: z.array(z.string().min(1).max(128)).max(128),
  failed: z.record(z.string(), z.string().max(500)),
  quarantined: z.record(z.string(), z.string().max(500)),
  providers: z.array(providerHealthSchema).max(32).optional(),
  // A module bug must never cut the server's link: an invalid status is dropped (read as absent)
  // and the rest of the frame is accepted. `invalidBedrockStatus` lets the gateway log the drop.
  bedrock: bedrockRuntimeStatusSchema.optional().catch(undefined),
});

const linkHelloSchema: z.ZodType<LinkHello> = z.object({
  pluginVersion: z.string(),
  pluginTarget: z.string().min(1).max(96).optional(),
  extensionRuntimeAbi: z.number().int().min(1).max(1000).optional(),
  minecraftVersion: z.string(),
  serverBrand: z.string(),
  onlinePlayers: nonNegativeInteger,
  runtimeCapabilities: z.array(z.string().min(1).max(120)).max(32).optional(),
  moduleHealth: moduleHealthSchema.optional(),
});

const linkHeartbeatSchema: z.ZodType<LinkHeartbeat> = z.object({
  onlinePlayers: nonNegativeInteger,
  tps: finiteNumber.optional(),
  heapUsedMb: nonNegativeInteger.optional(),
  heapMaxMb: nonNegativeInteger.optional(),
  moduleHealth: moduleHealthSchema.optional(),
});

const playerPositionSchema = z.object({
  name: z.string(),
  world: z.string(),
  x: finiteNumber,
  z: finiteNumber,
  yaw: finiteNumber.optional(),
  uuid: z.string().optional(),
  y: finiteNumber.optional(),
  health: finiteNumber.optional(),
  maxHealth: finiteNumber.optional(),
  armor: finiteNumber.optional(),
  chestplate: z.string().optional(),
  gamemode: z.enum(SERVER_GAME_MODES).optional(),
  ping: finiteNumber.optional(),
  foodLevel: finiteNumber.optional(),
  xpLevel: finiteNumber.optional(),
  flying: z.boolean().optional(),
  sneaking: z.boolean().optional(),
  onGround: z.boolean().optional(),
  op: z.boolean().optional(),
  muted: z.boolean().optional(),
});

const playerPositionsSchema: z.ZodType<PlayerPositions> = z.object({
  players: z.array(playerPositionSchema),
});

const npcPositionsSchema: z.ZodType<NpcPositions> = z.object({
  npcs: z.array(
    z.object({
      key: z.string().optional(),
      name: z.string(),
      world: z.string(),
      x: finiteNumber,
      z: finiteNumber,
      y: finiteNumber.optional(),
      yaw: finiteNumber.optional(),
      skin: z.string().optional(),
      health: finiteNumber.optional(),
      maxHealth: finiteNumber.optional(),
      armor: finiteNumber.optional(),
      chestplate: z.string().optional(),
    }),
  ),
});

const inventoryItemSchema = z.object({
  slot: z.number().int(),
  key: z.string(),
  customKey: z.string().optional(),
  amount: z.number().int(),
  meta: z
    .object({
      displayName: z.string().optional(),
      enchants: z.record(z.string(), z.number()).optional(),
      damage: z.number().optional(),
      maxDurability: z.number().optional(),
    })
    .optional(),
});

const nullableInventoryItemSchema = inventoryItemSchema.nullable();
const playerInventorySchema: z.ZodType<PlayerInventory> = z.object({
  uuid: z.string(),
  requestId: z.string(),
  slots: z.array(inventoryItemSchema),
  heldSlot: z.number().int(),
  equip: z.object({
    hand: nullableInventoryItemSchema,
    offhand: nullableInventoryItemSchema,
    head: nullableInventoryItemSchema,
    chest: nullableInventoryItemSchema,
    legs: nullableInventoryItemSchema,
    feet: nullableInventoryItemSchema,
  }),
  online: z.boolean(),
});

const placeholderSuggestionIdentitySchema = z.object({
  requestId: z.string().uuid(),
  search: z.string().max(500),
  cursor: z.string().min(1).max(128).optional(),
});
const placeholderSuggestionsPageSchema: z.ZodType<PlaceholderSuggestionsPage> =
  placeholderSuggestionIdentitySchema.extend({
    items: z
      .array(
        z.object({
          expansionIdentifier: z.string().min(1).max(128),
          placeholder: z.string().min(1).max(128),
        }),
      )
      .max(100),
    nextCursor: z.string().min(1).max(128).nullable(),
  });
const placeholderSuggestionsUnavailableSchema: z.ZodType<PlaceholderSuggestionsUnavailable> =
  placeholderSuggestionIdentitySchema;

/**
 * Diagnostics Module replies (ADR-0129). Bounds match what the engine asks for at most — 500 lines,
 * each cut at 4 KB by the module, and 1000 entries per listing page — so an oversized or malformed
 * reply is dropped rather than held.
 */
const diagnosticsLogSnapshotSchema: z.ZodType<DiagnosticsLogSnapshot> = z.object({
  requestId: z.string().uuid(),
  lines: z.array(z.string().max(4096)).max(500),
  truncated: z.boolean(),
  capturedAt: z.string().datetime({ offset: true }),
});
const diagnosticsFilesPageSchema: z.ZodType<DiagnosticsFilesPage> = z.object({
  requestId: z.string().uuid(),
  path: z.string().max(512),
  entries: z
    .array(
      z.object({
        name: z.string().min(1).max(512),
        kind: z.enum(["directory", "file"]),
        size: nonNegativeInteger,
        modifiedAt: z.string().datetime({ offset: true }),
      }),
    )
    .max(1000),
  nextCursor: z.string().min(1).max(128).nullable(),
});
const diagnosticsUnavailableSchema: z.ZodType<DiagnosticsUnavailable> = z.object({
  requestId: z.string().uuid(),
  reason: z.enum(["not_found", "busy", "failed"]),
});

/**
 * Server File Change replies (ADR-0130). A file read is text of at most 256 KB and 20 000 lines;
 * a preview carries at most 200 hunks whose lines and bytes total at most twice that; a backup list at most
 * 100 entries. Anything larger, or an outcome outside the contract, is dropped.
 */
const DIAGNOSTICS_CONTENT_MAX_BYTES = 262_144;
const DIAGNOSTICS_CONTENT_MAX_LINES = 20_000;
const DIAGNOSTICS_CHANGE_OUTCOMES = [
  "applied",
  "conflict",
  "not_found",
  "denied",
  "exists",
  "masked",
  "invalid",
  "failed",
] as const satisfies readonly DiagnosticsChangeOutcome[];
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const backupId = z.string().min(1).max(128);
const utf8Bytes = (lines: string[]) => lines.reduce((total, line) => total + Buffer.byteLength(line, "utf8"), 0);
const contentLines = z.array(z.string()).max(DIAGNOSTICS_CONTENT_MAX_LINES);

const diagnosticsFileContentSchema: z.ZodType<DiagnosticsFileContent> = z.object({
  requestId: z.string().uuid(),
  path: z.string().max(512),
  sha256: sha256Hex,
  size: nonNegativeInteger.max(DIAGNOSTICS_CONTENT_MAX_BYTES),
  lines: contentLines.refine((lines) => utf8Bytes(lines) <= DIAGNOSTICS_CONTENT_MAX_BYTES),
  maskedLines: z.array(z.number().int().positive()).max(DIAGNOSTICS_CONTENT_MAX_LINES),
});
const diagnosticsBackupsListSchema: z.ZodType<DiagnosticsBackupsList> = z.object({
  requestId: z.string().uuid(),
  path: z.string().max(512),
  backups: z
    .array(
      z.object({
        backupId,
        createdAt: z.string().datetime({ offset: true }),
        size: nonNegativeInteger,
      }),
    )
    .max(100),
});
const diagnosticsChangePreviewSchema: z.ZodType<DiagnosticsChangePreview> = z.object({
  requestId: z.string().uuid(),
  outcome: z.enum(DIAGNOSTICS_CHANGE_OUTCOMES),
  hunks: z
    .array(
      z.object({
        line: z.number().int().positive(),
        before: contentLines,
        after: contentLines,
      }),
    )
    .max(200)
    .refine(
      (hunks) =>
        hunks.reduce((total, hunk) => total + hunk.before.length + hunk.after.length, 0) <=
          2 * DIAGNOSTICS_CONTENT_MAX_LINES &&
        hunks.reduce((total, hunk) => total + utf8Bytes(hunk.before) + utf8Bytes(hunk.after), 0) <=
          2 * DIAGNOSTICS_CONTENT_MAX_BYTES,
    ),
  size: nonNegativeInteger,
  backup: z.enum(["kept", "too_large", "none"]),
});
const diagnosticsChangeResultSchema: z.ZodType<DiagnosticsChangeResult> = z.object({
  intentId: z.string().uuid(),
  outcome: z.enum(DIAGNOSTICS_CHANGE_OUTCOMES),
  sha256: sha256Hex.optional(),
  backupId: backupId.optional(),
});

const mapManifestSchema: z.ZodType<MapManifest> = z.object({
  worldKey: z.string().min(1).max(128),
  projection: z.literal("top-down-ortho"),
  tileSizePx: z.number().int().positive(),
  blocksPerTile: finiteNumber.positive(),
  imageFormat: z.string(),
  levels: z.array(nonNegativeInteger),
  worldMinX: finiteNumber,
  worldMinZ: finiteNumber,
  worldMaxX: finiteNumber,
  worldMaxZ: finiteNumber,
});

const mapTileSchema: z.ZodType<MapTile> = z.object({
  worldKey: z.string().min(1).max(128),
  level: nonNegativeInteger,
  tx: z.number().int(),
  ty: z.number().int(),
  worldMinX: finiteNumber,
  worldMinZ: finiteNumber,
  worldMaxX: finiteNumber,
  worldMaxZ: finiteNumber,
  rev: nonNegativeInteger,
  bytes: z.string(),
});

const mapViewportStartSchema: z.ZodType<MapViewportStart> = z.object({
  clientId: z.string().uuid(),
  requestId: z.string().uuid(),
  generation: nonNegativeInteger,
  worldKey: z.string().min(1).max(128),
  expectedTiles: nonNegativeInteger.max(256),
  manifest: mapManifestSchema,
});

const mapViewportTileSchema: z.ZodType<MapViewportTileChunk> = z.object({
  clientId: z.string().uuid(),
  requestId: z.string().uuid(),
  generation: nonNegativeInteger,
  index: nonNegativeInteger.max(255),
  tile: mapTileSchema,
});

const mapViewportCompleteSchema: z.ZodType<MapViewportComplete> = z.object({
  clientId: z.string().uuid(),
  requestId: z.string().uuid(),
  generation: nonNegativeInteger,
  worldKey: z.string().min(1).max(128),
  expectedTiles: nonNegativeInteger.max(256),
});

const mapViewportRejectedSchema: z.ZodType<MapViewportRejected> = z.object({
  clientId: z.string().uuid(),
  requestId: z.string().uuid(),
  generation: nonNegativeInteger,
  worldKey: z.string().min(1).max(128),
  reason: z.string().min(1).max(500).optional(),
});

const worldCatalogSchema: z.ZodType<WorldCatalog> = z.object({
  worlds: z
    .array(
      z.object({
        worldKey: z.string().min(1).max(128),
        displayName: z.string().min(1).max(128),
        lifecycle: z.enum(WORLD_LIFECYCLES),
        mapAvailability: z.enum(MAP_VIEW_AVAILABILITIES),
        tileCoverage: z.enum(MAP_TILE_COVERAGES),
        renderJob: z.enum(MAP_RENDER_JOB_STATES),
        renderCapabilities: z.array(z.enum(MAP_RENDER_CAPABILITIES)).max(MAP_RENDER_CAPABILITIES.length),
        spawnX: finiteNumber.optional(),
        spawnZ: finiteNumber.optional(),
      }),
    )
    .max(256),
  renderingPolicy: z.enum(MAP_RENDERING_POLICIES),
  renderingPolicyCapabilities: z
    .array(z.enum(MAP_RENDERING_POLICY_CAPABILITIES))
    .max(MAP_RENDERING_POLICY_CAPABILITIES.length),
});

const regionCatalogSchema: z.ZodType<RegionCatalogSnapshot> = z.object({
  requestId: z.string().uuid(),
  world: z.string().min(1).max(128),
  revision: z.string().max(128),
  observedAt: z.string().datetime(),
  warnings: z.array(z.string().max(500)).max(32),
  regions: z
    .array(
      z.object({
        providerId: z.string().min(1).max(128),
        authoredKey: z.string().min(1).max(256).optional(),
        drifted: z.boolean().optional(),
        world: z.string().min(1).max(128),
        type: z.enum(["polygon", "cuboid", "global"]),
        ownership: z.enum(["managed", "external"]),
        vertices: z.array(z.object({ x: z.number().int(), z: z.number().int() })).max(64),
        minimumY: z.number().int().nullable(),
        maximumY: z.number().int().nullable(),
        fullHeight: z.boolean(),
        priority: z.number().int(),
        parentId: z.string().max(128).nullable(),
        owners: z.array(z.string().max(128)).max(128),
        members: z.array(z.string().max(128)).max(128),
        groups: z.array(z.string().max(128)).max(128),
        flags: z.record(
          z.string().max(128),
          z.object({
            type: z.string().min(1).max(64),
            value: z.string().max(500),
          }),
        ),
        policy: z.record(z.string(), z.unknown()).optional().transform(normalizeRegionPolicy),
        revision: z.string().max(128),
      }),
    )
    .max(512),
});

const regionCatalogUnavailableSchema: z.ZodType<RegionCatalogUnavailable> = z.object({
  requestId: z.string().uuid(),
  world: z.string().min(1).max(128),
  reason: z.string().min(1).max(500),
});
const regionCatalogNotModifiedSchema: z.ZodType<RegionCatalogNotModified> = z.object({
  requestId: z.string().min(1).max(128),
  world: z.string().min(1).max(120),
  revision: z.string().min(1).max(128),
});

const playerModerateResultSchema: z.ZodType<PlayerModerateResult> = z.object({
  intentId: z.string().min(1),
  ok: z.boolean(),
  error: z.string().max(80).optional(),
  outcome: z.string().max(80).optional(),
  from: z.string().max(128).optional(),
  to: z.string().max(128).optional(),
});
const mapRenderResultSchema: z.ZodType<MapRenderResult> = playerModerateResultSchema;

/**
 * `story.variables.reset.result` (ADR-0132), strict: success carries the outcome and no error, a
 * failure carries a known error and no outcome. Anything else is dropped unsettled.
 */
const storyVariablesResetResultSchema: z.ZodType<StoryVariablesResetResult> = z.discriminatedUnion("ok", [
  z
    .object({
      intentId: z.string().uuid(),
      ok: z.literal(true),
      outcome: z
        .object({
          storyNamespace: z.string().min(1).max(128),
          variableKey: z.string().min(1).max(128).nullable(),
          clearedValues: z.number().int().nonnegative().safe(),
          clearedCompletions: z.number().int().nonnegative().safe(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      intentId: z.string().uuid(),
      ok: z.literal(false),
      error: z.enum(STORY_VARIABLES_RESET_ERRORS),
    })
    .strict(),
]);

const deploymentAckSchema: z.ZodType<DeploymentAck> = z.object({
  deliveryId: z.string().uuid(),
  runtimeSnapshotContentHash: z.string().regex(/^[a-f0-9]{64}$/),
  reasonCode: z.string().min(1).max(80).optional(),
  message: z.string().min(1).max(500).optional(),
});

const permissionProviderStatusSchema: z.ZodType<PermissionProviderStatusReport> = z.object({
  state: z.enum(["absent", "provisioned_compatible", "operator_compatible", "incompatible", "unavailable"]),
  providerVersion: z.string().min(1).max(64).nullable(),
  apiVersion: z.string().min(1).max(32).nullable(),
  requiredApiVersion: z.string().min(1).max(32),
  reason: z.string().max(500).nullable(),
  fingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  activeDeploymentId: z.string().min(1).max(128).optional(),
});

const permissionSnapshotStructuralSchema = z.object({
  jobId: z.string().uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  totalUsers: z.number().int().nonnegative(),
  state: z
    .object({
      roles: z.array(z.record(z.string(), z.unknown())).max(512),
      tracks: z.array(z.record(z.string(), z.unknown())).max(256),
      defaultRoleId: z.string().max(128).nullable(),
    })
    .passthrough(),
});
const permissionSnapshotUsersSchema = z.object({
  jobId: z.string().uuid(),
  cursor: z.string().max(128).nullable(),
  nextCursor: z.string().max(128).nullable(),
  totalUsers: z.number().int().nonnegative(),
  complete: z.boolean(),
  users: z.array(z.record(z.string(), z.unknown())).max(200),
});
const permissionSnapshotFailedSchema = z.object({
  jobId: z.string().uuid(),
  reason: z.string().min(1).max(500),
});
const permissionCatalogSourceSchema = z.enum(["bukkit-registered", "provider-known"]);
const permissionCatalogItemSchema = z
  .object({
    node: z.string().min(1).max(200),
    provenance: permissionCatalogSourceSchema,
    sources: z.array(permissionCatalogSourceSchema).min(1).max(2).optional(),
    description: z.string().max(500).optional(),
    default: z.string().max(32).optional(),
  })
  .passthrough();
const permissionCatalogSchema = z.object({
  nonExhaustive: z.literal(true),
  items: z
    .array(
      permissionCatalogItemSchema.extend({
        // Legacy peers may still include children. The revisioned protocol never does.
        children: z.array(z.string().max(200)).max(4096).optional(),
      }),
    )
    .max(5000),
});
const permissionCatalogManifestSchema = z.object({
  requestId: z.string().uuid(),
  syncId: z.string().uuid(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  totalItems: z.number().int().nonnegative().max(50_000),
  nonExhaustive: z.literal(true),
});
const permissionCatalogPageSchema = z.object({
  syncId: z.string().uuid(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  pageIndex: z.number().int().nonnegative().max(100_000),
  items: z.array(permissionCatalogItemSchema).max(100),
});

function payloadParser<T>(schema: z.ZodType<T>): (input: unknown) => T | null {
  return (input) => {
    const result = schema.safeParse(input);
    return result.success ? result.data : null;
  };
}

export function describePayloadParseError(schemaName: string, input: unknown): string | null {
  const schema = schemaName === "player.inventory" ? playerInventorySchema : null;
  if (!schema) return "unknown schema";
  const result = schema.safeParse(input);
  if (result.success) return null;
  return result.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || schemaName}: ${issue.message}`)
    .join("; ");
}

/**
 * Why a hello/heartbeat's `moduleHealth.bedrock` was dropped by the parser, or `null` when it was
 * absent or valid. Read off the raw payload: the parsed frame no longer carries the bad value.
 */
export function invalidBedrockStatus(payload: unknown): string | null {
  const bedrock = (payload as { moduleHealth?: { bedrock?: unknown } } | null)?.moduleHealth?.bedrock;
  if (bedrock === undefined) return null;
  const result = bedrockRuntimeStatusSchema.safeParse(bedrock);
  return result.success
    ? null
    : result.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")
        .slice(0, 300);
}

export const parseLinkHello = payloadParser(linkHelloSchema);
export const parseLinkHeartbeat = payloadParser(linkHeartbeatSchema);
export const parsePlayerPositions = payloadParser(playerPositionsSchema);
export const parseNpcPositions = payloadParser(npcPositionsSchema);
export const parsePlayerInventory = payloadParser(playerInventorySchema);
export const parsePlaceholderSuggestionsPage = payloadParser(placeholderSuggestionsPageSchema);
export const parsePlaceholderSuggestionsUnavailable = payloadParser(placeholderSuggestionsUnavailableSchema);
export const parseDiagnosticsLogSnapshot = payloadParser(diagnosticsLogSnapshotSchema);
export const parseDiagnosticsFilesPage = payloadParser(diagnosticsFilesPageSchema);
export const parseDiagnosticsUnavailable = payloadParser(diagnosticsUnavailableSchema);
export const parseDiagnosticsFileContent = payloadParser(diagnosticsFileContentSchema);
export const parseDiagnosticsBackupsList = payloadParser(diagnosticsBackupsListSchema);
export const parseDiagnosticsChangePreview = payloadParser(diagnosticsChangePreviewSchema);
export const parseDiagnosticsChangeResult = payloadParser(diagnosticsChangeResultSchema);
export const parseMapViewportStart = payloadParser(mapViewportStartSchema);
export const parseMapViewportTile = payloadParser(mapViewportTileSchema);
export const parseMapViewportComplete = payloadParser(mapViewportCompleteSchema);
export const parseMapViewportRejected = payloadParser(mapViewportRejectedSchema);
export const parseWorldCatalog = payloadParser(worldCatalogSchema);
export const parseRegionCatalog = payloadParser(regionCatalogSchema);
export const parseRegionCatalogUnavailable = payloadParser(regionCatalogUnavailableSchema);
export const parseRegionCatalogNotModified = payloadParser(regionCatalogNotModifiedSchema);
export const parsePlayerModerateResult = payloadParser(playerModerateResultSchema);
export const parseMapRenderResult = payloadParser(mapRenderResultSchema);
export const parseStoryVariablesResetResult = payloadParser(storyVariablesResetResultSchema);
export const parseDeploymentAck = payloadParser(deploymentAckSchema);
export const parsePermissionProviderStatus = payloadParser(permissionProviderStatusSchema);
export const parsePermissionSnapshotStructural = payloadParser(permissionSnapshotStructuralSchema);
export const parsePermissionSnapshotUsers = payloadParser(permissionSnapshotUsersSchema);
export const parsePermissionSnapshotFailed = payloadParser(permissionSnapshotFailedSchema);
export const parsePermissionCatalog = payloadParser(permissionCatalogSchema);
export const parsePermissionCatalogManifest = payloadParser(permissionCatalogManifestSchema);
export const parsePermissionCatalogPage = payloadParser(permissionCatalogPageSchema);

export function parseInboundGatewayFrame(raw: Buffer, maxBytes: number): InboundGatewayFrame {
  if (raw.byteLength > maxBytes) throw new Error("frame too large");

  const result = frameSchema.safeParse(JSON.parse(raw.toString("utf8")));
  if (result.success) return result.data;

  const reason = result.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "frame"}: ${issue.message}`)
    .join("; ");
  throw new Error(reason);
}
