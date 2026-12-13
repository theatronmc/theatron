import { Injectable } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import {
  CONTENT_KIND,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
  type WorldCatalog,
} from "@apeyron-engineering/shared-types";
import {
  WORLD_CATALOG_REQUESTED,
  type WorldCatalogRequestedEvent,
  type WorldCatalogRequestedResult,
} from "../events/world-catalog-query.events.ts";

@Injectable()
export class WorldBindingPreflightService {
  constructor(private readonly events: EventEmitter2) {}

  async reconcile(
    serverId: string,
    candidate: PublishCaptureCandidate,
  ): Promise<{
    candidate: PublishCaptureCandidate;
    diagnostics: AuthoringResourceDiagnostic[];
  }> {
    const catalog = await this.catalog(serverId);
    const worlds = catalog?.worlds ?? [];
    const knownWorlds = new Set(worlds.map((world) => world.worldKey));
    const onlyWorld = worlds.length === 1 ? worlds[0]?.worldKey : null;
    const diagnostics: AuthoringResourceDiagnostic[] = [];
    const placements = candidate.composition.placements.map((placement) => {
      if (!isSpatialPlacement(placement.kind)) return placement;
      const explicit = placementWorld(placement.body);
      if (explicit) {
        if (!knownWorlds.has(explicit))
          diagnostics.push(unresolvedDiagnostic(placement.key, explicit));
        return placement;
      }
      if (!onlyWorld) {
        diagnostics.push(unresolvedDiagnostic(placement.key, null));
        return placement;
      }
      return {
        ...placement,
        body: {
          ...placement.body,
          [placement.kind === CONTENT_KIND.NPC ? "worldKey" : "world"]: onlyWorld,
        },
      };
    });

    return {
      candidate: {
        ...candidate,
        composition: { ...candidate.composition, placements },
      },
      diagnostics,
    };
  }

  private async catalog(serverId: string): Promise<WorldCatalog | null> {
    const results = await this.events.emitAsync(
      WORLD_CATALOG_REQUESTED,
      { serverId } satisfies WorldCatalogRequestedEvent,
    );
    return (
      results.find(
        (result): result is WorldCatalogRequestedResult =>
          result === null ||
          (typeof result === "object" && result !== null && "worlds" in result),
      ) ?? null
    );
  }
}

function isSpatialPlacement(kind: string): boolean {
  return kind === CONTENT_KIND.NPC || kind === CONTENT_KIND.REGION || kind === "world-point";
}

function placementWorld(body: Record<string, unknown>): string | null {
  if (typeof body.worldKey === "string") return body.worldKey;
  return typeof body.world === "string" ? body.world : null;
}

function unresolvedDiagnostic(
  placementKey: string,
  worldKey: string | null,
): AuthoringResourceDiagnostic {
  return {
    code: "world.unresolved",
    path: `composition.placements.${placementKey}.body.world`,
    message: worldKey
      ? `The placement “${placementKey}” uses the world “${worldKey}”, which is not available on the server.`
      : `The placement “${placementKey}” has no world the server can resolve.`,
    details: { placementKey, worldKey },
  };
}
