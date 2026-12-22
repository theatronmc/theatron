import { Injectable, UnprocessableEntityException, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import { createHash } from "node:crypto";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { SpatialExtensionResourceRepository } from "engine/modules/authoring/database/repositories/spatial-extension-resource.repository.ts";
import { worldPointKind } from "engine/modules/authoring/schemas/kinds/world-point.kind.ts";

/** The World module uses the same point keys for teleportation, membership and map markers. */
@Injectable()
export class ExtensionWorldPointResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly resources: SpatialExtensionResourceRepository,
  ) {}
  onModuleInit() {
    const unique = <T extends { key: string }>(rows: T[]) => {
      if (new Set(rows.map((row) => row.key)).size !== rows.length || rows.length > 128)
        throw new UnprocessableEntityException("Map point identities must be unique within this server.");
      return rows;
    };
    this.unregister = this.registry.register("theatron:world-point", {
      catalog: async (serverId, query) => unique(await this.resources.catalog(serverId, "world-point", query)),
      resolve: async (serverId, keys) =>
        new Set(
          unique(await this.resources.catalog(serverId, "world-point", { keys, limit: 129 })).map((row) => row.key),
        ),
      freeze: async (serverId, keys, manager) =>
        new Map(
          unique(await this.resources.freeze(serverId, "world-point", keys, manager)).map((row) => {
            const parsed = worldPointKind.schema.safeParse(row.body);
            if (!parsed.success) throw new UnprocessableEntityException(`Map point ${row.label} is not publishable.`);
            const { key, kind, world, x, y, z } = parsed.data as {
              key: string;
              kind: string;
              world: string;
              x: number;
              y: number | null;
              z: number;
            };
            return [row.key, createHash("sha256").update(canonicalJson({ key, kind, world, x, y, z })).digest("hex")];
          }),
        ),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
