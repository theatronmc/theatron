import { Inject, Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import {
  WORLD_CATALOG_REQUESTED,
  type WorldCatalogRequestedEvent,
  type WorldCatalogRequestedResult,
} from "engine/modules/authoring";
import { SESSION_REGISTRY, type SessionRegistry } from "engine/modules/gateway/ports/session-registry.port.ts";

@Injectable()
export class WorldCatalogQueryListener {
  constructor(@Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry) {}

  @OnEvent(WORLD_CATALOG_REQUESTED)
  async onRequested(event: WorldCatalogRequestedEvent): Promise<WorldCatalogRequestedResult> {
    return (await this.registry.get(event.serverId))?.worldCatalog ?? null;
  }
}
