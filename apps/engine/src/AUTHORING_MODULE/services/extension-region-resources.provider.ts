import {
  Injectable,
  UnprocessableEntityException,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import {
  regionSpatialDigest,
  type RegionSpatialSource,
} from "@apeyron-engineering/shared-types";
import { ExtensionResourceRegistry } from "../../CORE_MODULE/services/extension-resource.registry.ts";
import { SpatialExtensionResourceRepository } from "../database/repositories/spatial-extension-resource.repository.ts";
import { regionSpatialSchema } from "../schemas/region-spatial.schema.ts";

/** Region resource semantics remain Authoring-owned; no extension code is loaded here. */
@Injectable()
export class ExtensionRegionResourcesProvider
  implements OnModuleInit, OnModuleDestroy
{
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly resources: SpatialExtensionResourceRepository,
  ) {}

  onModuleInit() {
    this.unregister = this.registry.register("theatron:region", {
      catalog: async (serverId, query) => {
        const rows = await this.resources.catalog(serverId, "region", query);
        this.requireUnique(rows);
        return rows;
      },
      resolve: async (serverId, keys) => {
        const rows = await this.resources.catalog(serverId, "region", {
          keys,
          limit: 129,
        });
        this.requireUnique(rows);
        return new Set(rows.map((row) => row.key));
      },
      freeze: async (serverId, keys, manager) => {
        const rows = await this.resources.freeze(serverId, "region", keys, manager);
        this.requireUnique(rows);
        return new Map(
          rows.map((row) => {
            const parsed = regionSpatialSchema.safeParse(row.body);
            if (!parsed.success)
              throw new UnprocessableEntityException(
                `The Region "${row.label}" has no publishable geometry.`,
              );
            // Mutable authoring passes through the same canonical schema as compilation.
            // Scenario resources are already compiled: validate, then retain their sealed vertex order.
            const body =
              row.origin === "direct"
                ? parsed.data
                : (row.body as unknown as RegionSpatialSource["body"]);
            if (
              typeof body.world !== "string" ||
              !Array.isArray(body.shape?.vertices)
            )
              throw new UnprocessableEntityException(
                `The Region "${row.label}" does not have a complete runtime geometry.`,
              );
            return [
              row.key,
              regionSpatialDigest({ key: row.key, schemaVersion: 2, body }),
            ];
          }),
        );
      },
    });
  }
  onModuleDestroy() {
    this.unregister?.();
    this.unregister = undefined;
  }

  private requireUnique(rows: { key: string }[]) {
    if (
      rows.length > 128 ||
      new Set(rows.map((row) => row.key)).size !== rows.length
    )
      throw new UnprocessableEntityException(
        "The composition contains duplicate Region identities or too many selected resources.",
      );
  }
}
