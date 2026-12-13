import type {
  ServerLinkState,
  ServerLinkStatus,
} from "@apeyron-engineering/shared-types";
import { LINK_STATUS_LABEL } from "./link-status";

export type FleetFilter = ServerLinkStatus | "deactivated";
export type FleetTab = FleetFilter | "all";
export const FLEET_FILTER_ORDER: FleetFilter[] = [
  "online",
  "offline",
  "deactivated",
  "never-connected",
];
export const FLEET_TAB_ORDER: FleetTab[] = ["all", ...FLEET_FILTER_ORDER];
export const FLEET_FILTER_LABEL: Record<FleetTab, string> = {
  all: "All",
  ...LINK_STATUS_LABEL,
  deactivated: "Deactivated",
};
export function fleetBucket(
  active: boolean,
  status: ServerLinkStatus,
): FleetFilter {
  return active ? status : "deactivated";
}
export type FleetLink = Pick<
  ServerLinkState,
  "status" | "onlinePlayers" | "tps"
>;
/** The same projection drives both clients; a suspended server never contributes live metrics. */
export function deriveFleetView<
  T extends { id: string; name: string; active?: boolean },
>(
  servers: readonly T[],
  links: ReadonlyMap<string, FleetLink>,
  filter: FleetTab | null = null,
  /** The tab words in the reader's language; the English defaults when omitted. */
  filterLabels: Record<FleetTab, string> = FLEET_FILTER_LABEL,
) {
  const counts: Record<FleetFilter, number> = {
    online: 0,
    offline: 0,
    deactivated: 0,
    "never-connected": 0,
  };
  let playersOnline = 0;
  let tpsSum = 0;
  let tpsCount = 0;
  let busiest: { name: string; players: number } | null = null;
  for (const server of servers) {
    const link = links.get(server.id);
    counts[
      fleetBucket(server.active ?? true, link?.status ?? "never-connected")
    ] += 1;
    if (!(server.active ?? true)) continue;
    const players = link?.onlinePlayers ?? 0;
    playersOnline += players;
    if (link?.tps != null) {
      tpsSum += link.tps;
      tpsCount += 1;
    }
    if (players > 0 && (busiest === null || players > busiest.players))
      busiest = { name: server.name, players };
  }
  const total = servers.length;
  const countFor = (tab: FleetTab) => (tab === "all" ? total : counts[tab]);
  const activeFilter = filter && countFor(filter) > 0 ? filter : "all";
  const bucketFor = (server: T) =>
    fleetBucket(
      server.active ?? true,
      links.get(server.id)?.status ?? "never-connected",
    );
  const visible =
    activeFilter === "all"
      ? [...servers].sort(
          (a, b) =>
            FLEET_FILTER_ORDER.indexOf(bucketFor(a)) -
            FLEET_FILTER_ORDER.indexOf(bucketFor(b)),
        )
      : servers.filter((server) => bucketFor(server) === activeFilter);
  return {
    counts,
    total,
    activeFilter,
    visible,
    stats: {
      playersOnline,
      avgTps: tpsCount > 0 ? tpsSum / tpsCount : null,
      busiest,
    },
    filters: FLEET_TAB_ORDER.map((value) => ({
      value,
      label: filterLabels[value],
      count: countFor(value),
    })),
  };
}
