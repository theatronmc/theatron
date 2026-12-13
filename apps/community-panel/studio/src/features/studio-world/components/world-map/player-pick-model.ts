import type { useTranslations } from "next-intl";
import { normalizeNpcYaw, type PlayerPosition } from "@apeyron-engineering/shared-types";
import type { MapMarker } from "@/features/authoring-kernel/public";
import { playerKey } from "./map-legend/legend-model";

export const PLAYER_PICK_LIMIT = 5;

/** Distance in blocks beyond which the captured position is considered stale. */
export const PLAYER_PICK_DRIFT_WARNING = 2;

export type PlayerPickReason =
  | "offline"
  | "other-world"
  | "no-vertical-position"
  | "spectator"
  | "airborne";

export type PlayerPickT = ReturnType<typeof useTranslations<"MapPlayerPick">>;

export interface PlayerCapture {
  world: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface PickTarget {
  world: string;
  x: number;
  z: number;
}

export function pickReason(player: PlayerPosition | undefined, world: string): PlayerPickReason | null {
  if (!player) return "offline";
  if (player.world !== world) return "other-world";
  if (typeof player.y !== "number" || player.onGround === undefined) return "no-vertical-position";
  if (player.gamemode === "spectator") return "spectator";
  if (player.flying === true || player.onGround !== true) return "airborne";
  return null;
}

function horizontalDistance(player: PlayerPosition, target: PickTarget): number | null {
  if (player.world !== target.world) return null;
  return Math.round(Math.hypot(player.x - target.x, player.z - target.z));
}

/** Rank once on open so polling cannot move a row under the pointer. */
export function freezePickOrder(players: readonly PlayerPosition[], target: PickTarget): string[] {
  return [...players]
    .sort((a, b) => {
      const da = horizontalDistance(a, target);
      const db = horizontalDistance(b, target);
      if (da !== null && db !== null) return da - db || a.name.localeCompare(b.name);
      if (da !== null) return -1;
      if (db !== null) return 1;
      return a.name.localeCompare(b.name);
    })
    .map(playerKey);
}

/** Append new arrivals without reordering listed players. */
export function extendPickOrder(order: readonly string[], players: readonly PlayerPosition[]): string[] {
  const listed = new Set(order);
  const joined = players.map(playerKey).filter((key) => !listed.has(key));
  return joined.length ? [...order, ...joined] : [...order];
}

export type Stillness = ReadonlyMap<string, StillnessEntry>;

interface StillnessEntry {
  x: number;
  y: number | undefined;
  z: number;
  since: number;
  moving: boolean;
}

export function trackStillness(prev: Stillness, players: readonly PlayerPosition[], now: number): Stillness {
  const next = new Map<string, StillnessEntry>();
  for (const p of players) {
    const key = playerKey(p);
    const before = prev.get(key);
    const same = before && before.x === p.x && before.y === p.y && before.z === p.z;
    next.set(key, same
      ? { ...before, moving: false }
      : { x: p.x, y: p.y, z: p.z, since: now, moving: before !== undefined });
  }
  return next;
}

export function stillnessLabel(stillness: Stillness, key: string, now: number, t: PlayerPickT): string | null {
  const entry = stillness.get(key);
  if (!entry) return null;
  if (entry.moving) return t("moving");
  const seconds = Math.floor((now - entry.since) / 1000);
  return seconds >= 1 ? t("stillFor", { seconds: String(seconds) }) : null;
}

export interface PlayerPickRow {
  key: string;
  player: PlayerPosition;
  online: boolean;
  distance: number | null;
  reason: PlayerPickReason | null;
}

export function pickRows(input: {
  order: readonly string[];
  online: readonly PlayerPosition[];
  /** Keep departed players visible as disabled rows. */
  known: ReadonlyMap<string, PlayerPosition>;
  target: PickTarget;
  query: string;
}): { rows: PlayerPickRow[]; more: number } {
  const live = new Map(input.online.map((p) => [playerKey(p), p]));
  const needle = input.query.trim().toLocaleLowerCase();
  const matches: PlayerPickRow[] = [];
  for (const key of input.order) {
    const current = live.get(key);
    const player = current ?? input.known.get(key);
    if (!player) continue;
    if (needle && !player.name.toLocaleLowerCase().includes(needle)) continue;
    matches.push({
      key,
      player,
      online: Boolean(current),
      distance: horizontalDistance(player, input.target),
      reason: pickReason(current, input.target.world),
    });
  }
  return {
    rows: matches.slice(0, PLAYER_PICK_LIMIT),
    more: Math.max(0, matches.length - PLAYER_PICK_LIMIT),
  };
}

export function capturePlayer(player: PlayerPosition): PlayerCapture | null {
  if (typeof player.y !== "number") return null;
  return {
    world: player.world,
    x: player.x,
    y: player.y,
    z: player.z,
    yaw: normalizeNpcYaw(player.yaw ?? 0),
  };
}

export function captureDrift(capture: PlayerCapture, player: PlayerPosition | undefined): number | null {
  if (!player || player.world !== capture.world) return null;
  return Math.round(Math.hypot(player.x - capture.x, (player.y ?? capture.y) - capture.y, player.z - capture.z));
}

export function capturePatch(capture: PlayerCapture): Pick<MapMarker, "x" | "y" | "z" | "orientation"> {
  return { x: capture.x, y: capture.y, z: capture.z, orientation: { yaw: capture.yaw, pitch: 0 } };
}
