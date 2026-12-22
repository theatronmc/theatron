import { Inject, Injectable } from "@nestjs/common";
import type {
  LivePlayerDetail,
  LivePlayerRoster,
  LivePlayerSummary,
  PlayerPosition,
} from "@apeyron-engineering/shared-types";
import { SESSION_REGISTRY, type SessionRegistry } from "engine/modules/gateway/ports/session-registry.port.ts";
import type { LivePlayerQueryDto } from "engine/modules/gateway/dtos/live-player-query.dto.ts";

const DEFAULT_PAGE_SIZE = 24;

function playerKey(player: PlayerPosition): string {
  return player.uuid ?? player.name;
}

function comparePlayers(left: PlayerPosition, right: PlayerPosition): number {
  const folded = left.name.toLocaleLowerCase("en-US").localeCompare(right.name.toLocaleLowerCase("en-US"), "en-US");
  return (
    folded || left.name.localeCompare(right.name, "en-US") || playerKey(left).localeCompare(playerKey(right), "en-US")
  );
}

function snapshotStateOf(presenceLoaded: boolean, positions: unknown): LivePlayerRoster["snapshotState"] {
  if (!presenceLoaded) return "unavailable";
  return positions === undefined ? "pending" : "ready";
}

function compact(player: PlayerPosition): LivePlayerSummary {
  return {
    key: playerKey(player),
    name: player.name,
    ...(player.uuid === undefined ? {} : { uuid: player.uuid }),
    world: player.world,
    ...(player.health === undefined ? {} : { health: player.health }),
    ...(player.maxHealth === undefined ? {} : { maxHealth: player.maxHealth }),
    ...(player.armor === undefined ? {} : { armor: player.armor }),
    ...(player.gamemode === undefined ? {} : { gamemode: player.gamemode }),
    ...(player.ping === undefined ? {} : { ping: player.ping }),
  };
}

@Injectable()
export class LivePlayerService {
  constructor(@Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry) {}

  async roster(serverId: string, query: LivePlayerQueryDto): Promise<LivePlayerRoster> {
    const session = await this.registry.get(serverId);
    const presenceLoaded = session?.moduleHealth?.loaded.includes("presence") === true;
    const online = presenceLoaded ? (session.positions ?? []) : [];
    const needle = query.search?.trim().toLocaleLowerCase("en-US") ?? "";
    const filtered = online
      .filter((player) => player.name.toLocaleLowerCase("en-US").includes(needle))
      .sort(comparePlayers);
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const offset = query.offset ?? 0;

    return {
      items: filtered.slice(offset, offset + limit).map(compact),
      limit,
      offset,
      total: filtered.length,
      onlineTotal: online.length,
      snapshotState: snapshotStateOf(presenceLoaded, session?.positions),
    };
  }

  async detail(serverId: string, key: string): Promise<LivePlayerDetail> {
    const session = await this.registry.get(serverId);
    const snapshotState = snapshotStateOf(
      session?.moduleHealth?.loaded.includes("presence") === true,
      session?.positions,
    );
    const foldedKey = key.toLocaleLowerCase("en-US");
    const player =
      snapshotState === "ready"
        ? (session?.positions?.find(
            (candidate) => candidate.uuid === key || candidate.name.toLocaleLowerCase("en-US") === foldedKey,
          ) ?? null)
        : null;
    return { player, snapshotState };
  }
}
