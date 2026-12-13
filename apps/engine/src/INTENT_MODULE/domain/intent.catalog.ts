import { BadRequestException } from "@nestjs/common";
import {
  DIAGNOSTICS_MODULE_ID,
  SERVER_GAME_MODES,
  type DiagnosticsChange,
  type DiagnosticsChangeOp,
  type PlayerBan,
  type PlayerGamemode,
  type PlayerKick,
  type PlayerMute,
  type PlayerTeleport,
  type MapRenderWorldIntent,
  type MapRenderingPolicyIntent,
  type PlayerPermissionRoleAction,
  type PlayerPermissionTrackAction,
  type ServerGameMode,
  type StoryVariablesReset,
} from "@apeyron-engineering/shared-types";
import type { Intent } from "../database/entities/intent.entity.ts";

/**
 * THE TYPE-KEYED CATALOG (ADR-0011).
 *
 * Each intent type is `{ validate, buildPayload }`. The dispatcher (`IntentService.create`)
 * looks an entry up by key and calls it — **it never branches on the type**. Adding a fifth
 * type is one entry here plus a plugin executor; it is NOT an `if (type === …)` in the
 * dispatch path, and an `if` appearing there is the regression ADR-0011 forbids. `player.kick`
 * is exactly B1's seed, so B1 inherits this catalog rather than forking a second control path.
 *
 * The four moderation types ship for v1 (ADR-0033). Their frame TYPE equals their intent type
 * (`player.kick` → the `player.kick` frame), so the dispatcher wraps the payload built here in
 * `gatewayFrame(intent.type, payload)` with no per-type knowledge.
 */
export const MODERATION_INTENT_TYPES = [
  "player.kick",
  "player.ban",
  "player.mute",
  "player.gamemode",
] as const;

export type ModerationIntentType = (typeof MODERATION_INTENT_TYPES)[number];

/**
 * Control intents = moderation plus `player.teleport` (map-driven, sprint 18). Teleport is not
 * a moderation verb but rides the identical audited path (catalog entry + `DISPATCH_BUS` frame +
 * plugin executor, no dispatcher branch), so it lives in the same catalog rather than forking a
 * second control plane. The DTO and the entity key off THIS superset.
 */
export const MAP_CONTROL_INTENT_TYPES = [
  "map.render.full.start",
  "map.render.full.resume",
  "map.render.cancel",
  "map.rendering.pause",
  "map.rendering.resume",
] as const;

/**
 * Story State control (ADR-0132): an operator resets the live Story State of the server's ACTIVE
 * namespace. Owned by the plugin's Quest module; the frame type equals the intent type.
 */
export const STORY_CONTROL_INTENT_TYPES = ["story.variables.reset"] as const;

export const CONTROL_INTENT_TYPES = [
  ...MODERATION_INTENT_TYPES,
  "player.teleport",
  "player.permission.assign",
  "player.permission.remove",
  "player.permission.promote",
  "player.permission.demote",
  ...MAP_CONTROL_INTENT_TYPES,
  ...STORY_CONTROL_INTENT_TYPES,
] as const;

export type ControlIntentType = (typeof CONTROL_INTENT_TYPES)[number];

/**
 * Validate and normalize params before saving the intent. Include its ID in the
 * gateway payload so the plugin result settles the same row.
 */
export interface IntentTypeDef {
  validate(raw: Record<string, unknown>): Record<string, unknown>;
  buildPayload(
    intent: Intent,
  ):
    | PlayerKick
    | PlayerBan
    | PlayerMute
    | PlayerGamemode
    | PlayerTeleport
    | MapRenderWorldIntent
    | MapRenderingPolicyIntent
    | PlayerPermissionRoleAction
    | PlayerPermissionTrackAction
    | StoryVariablesReset;
  target: "player" | "world" | "server";
  requiredModule: "map" | "moderation" | "regions" | "permissions" | "quest";
  /**
   * Tenant Support Mode may not issue this type (403, same refusal as `TenantSupportWriteGuard`).
   * Checked generically by the dispatcher from this flag — never by type name.
   */
  refusedInSupportMode?: true;
}

function stablePermissionId(raw: Record<string, unknown>, field: "roleId" | "trackId") {
  const value = raw[field];
  if (typeof value !== "string" || value.length < 1 || value.length > 128 || Object.keys(raw).some((key) => key !== field)) {
    throw new BadRequestException(`params.${field} is required and must be at most 128 characters.`);
  }
  return { [field]: value };
}

function playerUuid(intent: Intent): string {
  if (!intent.targetUuid)
    throw new Error(`Player intent ${intent.id} has no target uuid`);
  return intent.targetUuid;
}

function worldParams(raw: Record<string, unknown>): { worldKey: string } {
  if (
    typeof raw.worldKey !== "string" ||
    raw.worldKey.length === 0 ||
    raw.worldKey.length > 128
  ) {
    throw new BadRequestException(
      "params.worldKey must be a non-empty string (≤128 chars).",
    );
  }
  return { worldKey: raw.worldKey };
}

/** The Story/resource key grammar the authoring kinds enforce (`namespace:path`), ≤128 chars. */
const STORY_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;

/** `{}` resets every Variable; `{ variableKey }` resets one. Anything else is a 400. */
function storyResetParams(raw: Record<string, unknown>): { variableKey?: string } {
  const extra = Object.keys(raw).filter((key) => key !== "variableKey");
  if (extra.length > 0) {
    throw new BadRequestException(`params may only carry variableKey (unexpected: ${extra.join(", ")}).`);
  }
  if (!Object.hasOwn(raw, "variableKey")) return {};
  const key = raw.variableKey;
  if (typeof key !== "string" || key.length < 1 || key.length > 128 || !STORY_KEY.test(key)) {
    throw new BadRequestException("params.variableKey must be a Story Variable key (namespace:path, ≤128 chars).");
  }
  return { variableKey: key };
}

function noParams(raw: Record<string, unknown>): Record<string, never> {
  if (Object.keys(raw).length > 0)
    throw new BadRequestException("params must be empty for this action.");
  return {};
}

/** Minecraft's hard world-border limit (blocks). A teleport target beyond it is nonsensical. */
const WORLD_COORD_LIMIT = 30_000_000;

/**
 * A finite, in-bounds world coordinate — used for teleport x/z. Rejects NaN/Infinity, non-numbers,
 * and values past the world border, so an absurd coordinate is refused at the API rather than
 * reaching the plugin and forcing a giant chunk generation on the main thread.
 */
function worldCoordinate(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new BadRequestException(`params.${field} must be a finite number.`);
  }
  if (Math.abs(value) > WORLD_COORD_LIMIT) {
    throw new BadRequestException(
      `params.${field} is outside the world border.`,
    );
  }
  return value;
}

/** A reason string, when present, is a bounded human string. Shared by kick/ban/mute. */
function validateReason(raw: Record<string, unknown>): { reason?: string } {
  const { reason } = raw;
  if (reason === undefined || reason === null) return {};
  if (typeof reason !== "string") {
    throw new BadRequestException("params.reason must be a string.");
  }
  if (reason.length > 256) {
    throw new BadRequestException(
      "params.reason must be at most 256 characters.",
    );
  }
  return { reason };
}

export const INTENT_CATALOG: Record<ControlIntentType, IntentTypeDef> = {
  "player.kick": {
    target: "player",
    requiredModule: "moderation",
    validate: (raw) => validateReason(raw),
    buildPayload: (intent): PlayerKick => ({
      intentId: intent.id,
      uuid: playerUuid(intent),
      reason: (intent.params as { reason?: string }).reason,
    }),
  },
  "player.ban": {
    target: "player",
    requiredModule: "moderation",
    validate: (raw) => validateReason(raw),
    buildPayload: (intent): PlayerBan => ({
      intentId: intent.id,
      uuid: playerUuid(intent),
      reason: (intent.params as { reason?: string }).reason,
    }),
  },
  "player.mute": {
    target: "player",
    requiredModule: "moderation",
    validate: (raw) => {
      if (typeof raw.muted !== "boolean") {
        throw new BadRequestException(
          "params.muted (boolean) is required for player.mute.",
        );
      }
      return { muted: raw.muted, ...validateReason(raw) };
    },
    buildPayload: (intent): PlayerMute => {
      const params = intent.params as { muted: boolean; reason?: string };
      return {
        intentId: intent.id,
        uuid: playerUuid(intent),
        muted: params.muted,
        reason: params.reason,
      };
    },
  },
  "player.gamemode": {
    target: "player",
    requiredModule: "moderation",
    validate: (raw) => {
      if (!SERVER_GAME_MODES.includes(raw.mode as ServerGameMode)) {
        throw new BadRequestException(
          `params.mode must be one of: ${SERVER_GAME_MODES.join(", ")}.`,
        );
      }
      return { mode: raw.mode as ServerGameMode };
    },
    buildPayload: (intent): PlayerGamemode => ({
      intentId: intent.id,
      uuid: playerUuid(intent),
      mode: (intent.params as { mode: ServerGameMode }).mode,
    }),
  },
  "player.teleport": {
    target: "player",
    requiredModule: "regions",
    validate: (raw) => {
      if (
        typeof raw.world !== "string" ||
        raw.world.length === 0 ||
        raw.world.length > 64
      ) {
        throw new BadRequestException(
          "params.world must be a non-empty string (≤64 chars).",
        );
      }
      // Only x/z: the map is top-down and the plugin keeps the player's current height (ADR-0011).
      return {
        world: raw.world,
        x: worldCoordinate(raw.x, "x"),
        z: worldCoordinate(raw.z, "z"),
      };
    },
    buildPayload: (intent): PlayerTeleport => {
      const params = intent.params as { world: string; x: number; z: number };
      return {
        intentId: intent.id,
        uuid: playerUuid(intent),
        world: params.world,
        x: params.x,
        z: params.z,
      };
    },
  },
  "player.permission.assign": {
    target: "player", requiredModule: "permissions",
    validate: (raw) => stablePermissionId(raw, "roleId"),
    buildPayload: (intent): PlayerPermissionRoleAction => ({ intentId: intent.id, uuid: playerUuid(intent), roleId: String(intent.params.roleId) }),
  },
  "player.permission.remove": {
    target: "player", requiredModule: "permissions",
    validate: (raw) => stablePermissionId(raw, "roleId"),
    buildPayload: (intent): PlayerPermissionRoleAction => ({ intentId: intent.id, uuid: playerUuid(intent), roleId: String(intent.params.roleId) }),
  },
  "player.permission.promote": {
    target: "player", requiredModule: "permissions",
    validate: (raw) => stablePermissionId(raw, "trackId"),
    buildPayload: (intent): PlayerPermissionTrackAction => ({ intentId: intent.id, uuid: playerUuid(intent), trackId: String(intent.params.trackId) }),
  },
  "player.permission.demote": {
    target: "player", requiredModule: "permissions",
    validate: (raw) => stablePermissionId(raw, "trackId"),
    buildPayload: (intent): PlayerPermissionTrackAction => ({ intentId: intent.id, uuid: playerUuid(intent), trackId: String(intent.params.trackId) }),
  },
  "map.render.full.start": {
    target: "world",
    requiredModule: "map",
    validate: worldParams,
    buildPayload: (intent) => ({
      intentId: intent.id,
      worldKey: String(intent.params.worldKey),
    }),
  },
  "map.render.full.resume": {
    target: "world",
    requiredModule: "map",
    validate: worldParams,
    buildPayload: (intent) => ({
      intentId: intent.id,
      worldKey: String(intent.params.worldKey),
    }),
  },
  "map.render.cancel": {
    target: "world",
    requiredModule: "map",
    validate: worldParams,
    buildPayload: (intent) => ({
      intentId: intent.id,
      worldKey: String(intent.params.worldKey),
    }),
  },
  "map.rendering.pause": {
    target: "server",
    requiredModule: "map",
    validate: noParams,
    buildPayload: (intent) => ({ intentId: intent.id }),
  },
  "map.rendering.resume": {
    target: "server",
    requiredModule: "map",
    validate: noParams,
    buildPayload: (intent) => ({ intentId: intent.id }),
  },
  "story.variables.reset": {
    target: "server",
    requiredModule: "quest",
    refusedInSupportMode: true,
    validate: storyResetParams,
    buildPayload: (intent): StoryVariablesReset => {
      const { variableKey } = intent.params as { variableKey?: string };
      return variableKey === undefined ? { intentId: intent.id } : { intentId: intent.id, variableKey };
    },
  },
};

/**
 * Server File Change Intents (ADR-0130). Kept OUT of {@link CONTROL_INTENT_TYPES} on purpose:
 * the public `POST api/tenants/intents` validates against that list, and these are created only
 * by an approval decision (`IntentService.dispatchApprovedFileChange`). Their frame is always
 * `diagnostics.change.request` and carries content the ledger never stores, so the payload is
 * built from the approved change, not from the row.
 */
export const SERVER_FILE_INTENT_TYPES = [
  "server.file.edit",
  "server.file.create",
  "server.file.delete",
  "server.file.move",
  "server.file.restore",
] as const;

export type ServerFileIntentType = (typeof SERVER_FILE_INTENT_TYPES)[number];

export type IntentType = ControlIntentType | ServerFileIntentType;

export interface ServerFileIntentTypeDef {
  op: DiagnosticsChangeOp;
  target: "server";
  requiredModule: typeof DIAGNOSTICS_MODULE_ID;
}

export const SERVER_FILE_INTENT_CATALOG: Record<ServerFileIntentType, ServerFileIntentTypeDef> = {
  "server.file.edit": { op: "edit", target: "server", requiredModule: DIAGNOSTICS_MODULE_ID },
  "server.file.create": { op: "create", target: "server", requiredModule: DIAGNOSTICS_MODULE_ID },
  "server.file.delete": { op: "delete", target: "server", requiredModule: DIAGNOSTICS_MODULE_ID },
  "server.file.move": { op: "move", target: "server", requiredModule: DIAGNOSTICS_MODULE_ID },
  "server.file.restore": { op: "restore", target: "server", requiredModule: DIAGNOSTICS_MODULE_ID },
};

export function serverFileIntentType(op: DiagnosticsChangeOp): ServerFileIntentType {
  return `server.file.${op}`;
}

/**
 * What the ledger keeps of an approved change: operation, path(s), expected hash, backup id, and
 * sizes — never content or replacement text (ADR-0130).
 */
export function serverFileIntentParams(change: DiagnosticsChange): Record<string, unknown> {
  switch (change.op) {
    case "edit":
      return {
        op: change.op,
        path: change.path,
        expectedSha256: change.expectedSha256,
        replacementCount: change.replacements.length,
      };
    case "create":
      return { op: change.op, path: change.path, contentBytes: Buffer.byteLength(change.content, "utf8") };
    case "delete":
      return { op: change.op, path: change.path, expectedSha256: change.expectedSha256 };
    case "move":
      return { op: change.op, path: change.from, to: change.to, expectedSha256: change.expectedSha256 };
    case "restore":
      return { op: change.op, path: change.path, backupId: change.backupId };
  }
}
