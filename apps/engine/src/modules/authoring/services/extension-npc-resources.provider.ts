import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import { createHash } from "node:crypto";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { SpatialExtensionResourceRepository } from "engine/modules/authoring/database/repositories/spatial-extension-resource.repository.ts";
import { validateNpcPlacementBody } from "engine/modules/authoring/schemas/npc-placement.schema.ts";

/** References identify a deployed NPC placement and its definition; its live state remains provider-owned. */
@Injectable()
export class ExtensionNpcResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly resources: SpatialExtensionResourceRepository,
  ) {}
  onModuleInit() {
    this.unregister = this.registry.register("theatron:npc", {
      catalog: (server, query) => this.resources.catalog(server, "npc", query),
      resolve: async (server, keys) =>
        new Set((await this.resources.catalog(server, "npc", { keys, limit: 129 })).map((row) => row.key)),
      freeze: async (server, keys, manager) =>
        new Map(
          (await this.resources.freeze(server, "npc", keys, manager)).map((row) => {
            const body = validateNpcPlacementBody(row.body);
            return [
              row.key,
              createHash("sha256")
                .update(canonicalJson({ key: row.key, definitionKey: body.definitionKey }))
                .digest("hex"),
            ];
          }),
        ),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
