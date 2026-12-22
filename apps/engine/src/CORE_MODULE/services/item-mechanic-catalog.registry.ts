import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type {
  ItemInteractionBinding,
  ItemMechanicPresetCatalog,
  ItemMechanicPresetIssue,
} from "@apeyron-engineering/shared-types";

export interface ItemPresetSelection {
  serverId: string;
  lockDigest: string;
}
/** A published extension release: what the platform catalogue derives store requirements from (Sprint 183). */
export interface PublishedExtensionEntries {
  extensionId: string;
  version: string;
  entryIds: string[];
}
export interface ItemMechanicCatalogProvider {
  /** Every public, non-withdrawn release for `target`, with the entry ids its manifest provides. */
  /** Public releases of these lanes, by lane (a lane with none is absent). */
  publishedEntriesByTarget(targets: readonly string[]): Promise<Map<string, PublishedExtensionEntries[]>>;
  catalog(serverId: string, expectedLockDigest?: string): Promise<ItemMechanicPresetCatalog>;
  validatePrograms(
    itemKey: string,
    bindings: ItemInteractionBinding[],
    selection: ItemPresetSelection,
  ): Promise<ItemMechanicPresetIssue[]>;
  lockSelection(selection: ItemPresetSelection, manager?: EntityManager): Promise<void>;
}
/** Module boundary: Extension owns selection/compilation; Authoring owns the Item save unit. */
@Injectable()
export class ItemMechanicCatalogRegistry {
  private provider?: ItemMechanicCatalogProvider;
  register(provider: ItemMechanicCatalogProvider): () => void {
    if (this.provider) throw new Error("Item mechanic catalog provider already registered");
    this.provider = provider;
    return () => {
      if (this.provider === provider) this.provider = undefined;
    };
  }
  catalog(serverId: string, expectedLockDigest?: string) {
    return this.require().catalog(serverId, expectedLockDigest);
  }
  validatePrograms(itemKey: string, bindings: ItemInteractionBinding[], selection: ItemPresetSelection) {
    return this.require().validatePrograms(itemKey, bindings, selection);
  }
  lockSelection(selection: ItemPresetSelection, manager?: EntityManager) {
    return this.require().lockSelection(selection, manager);
  }
  publishedEntriesByTarget(targets: readonly string[]) {
    return this.require().publishedEntriesByTarget(targets);
  }
  private require(): ItemMechanicCatalogProvider {
    if (!this.provider) throw new ServiceUnavailableException("Mechanics catalog unavailable.");
    return this.provider;
  }
}
