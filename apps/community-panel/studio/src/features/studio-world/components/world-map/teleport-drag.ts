import type { useTranslations } from "next-intl";
import type { PlayerPosition } from "@apeyron-engineering/shared-types";
import { playerKey } from "./map-legend/legend-model";

export interface PlayerOverride {
  key: string;
  x: number;
  z: number;
}

/** Overlay drag or pending teleport coordinates. Return the original array when neither is active. */
export function resolveRenderedPlayers(
  players: PlayerPosition[],
  drag: PlayerOverride | null,
  pending: PlayerOverride | null,
): PlayerPosition[] {
  if (!drag && !pending) return players;
  return players.map((p) => {
    const key = playerKey(p);
    const dragged = drag?.key === key ? drag : null;
    const o = dragged ?? (pending?.key === key ? pending : null);
    return o ? { ...p, x: o.x, z: o.z } : p;
  });
}

export function isNear(a: { x: number; z: number }, b: { x: number; z: number }, blocks: number): boolean {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz <= blocks * blocks;
}

type TeleportT = ReturnType<typeof useTranslations<"MapTeleport">>;

export function teleportFailureMessage(error: string | null | undefined, t: TeleportT): string {
  if (error === "surface-unavailable") return t("failure.surfaceUnavailable");
  if (error === "player-offline") return t("failure.playerOffline");
  if (error === "world-missing") return t("failure.worldMissing");
  return t("failure.failed");
}
