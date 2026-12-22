import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { itemDefinitionDigest } from "@apeyron-engineering/shared-types";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { CompositionItemRefRepository } from "engine/modules/authoring/database/repositories/composition-item-ref.repository.ts";

/** Item references resolve only through the selected server's canonical Item inclusions. */
@Injectable()
export class ExtensionItemResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly items: CompositionItemRefRepository,
  ) {}

  onModuleInit() {
    this.unregister = this.registry.register("theatron:item", {
      catalog: (serverId, query) => this.items.extensionCatalog(serverId, query),
      resolve: async (serverId, keys) =>
        new Set(
          (
            await this.items.extensionCatalog(serverId, {
              keys,
              limit: 128,
            })
          ).map((item) => item.key),
        ),
      freeze: async (serverId, keys, manager) =>
        new Map(
          (await this.items.freezeExtensionItems(serverId, keys, manager)).map((item) => [
            item.key,
            itemDefinitionDigest(item.key, item.body),
          ]),
        ),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
    this.unregister = undefined;
  }
}
