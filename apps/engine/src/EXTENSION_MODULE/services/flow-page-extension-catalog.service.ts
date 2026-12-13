import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import type {
  FlowPageExtensionCatalog,
  FlowPageExtensionCatalogItem,
} from "@apeyron-engineering/shared-types";
import type { ExtensionNodeCatalog } from "@apeyron-engineering/shared-types/extensions";
import {
  FlowPageExtensionCatalogRegistry,
  type FlowPageExtensionCatalogProvider,
  type FlowPageExtensionCatalogQuery,
} from "../../AUTHORING_MODULE/ports/flow-page-extension-catalog.port.ts";
import { ServerExtensionDesiredRepository } from "../database/repositories/server-extension-desired.repository.ts";
import type { EntityManager } from "typeorm";
import {
  isPageNodeCandidate,
  pageNodeCatalogItem,
} from "../domain/page-node-entries.ts";

/**
 * The server's node catalog narrowed to what a Flow Page can run, one catalog page at a time under
 * the same selection digest and cursor. A page that holds no usable entry is skipped, so a page
 * only ends empty on the last one. Asked for entries, it reads on until it has found them all, or
 * the last page, and answers them in one page.
 */
@Injectable()
export class FlowPageExtensionCatalogService
  implements FlowPageExtensionCatalogProvider, OnModuleInit, OnModuleDestroy
{
  private unregister?: () => void;
  constructor(
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly registry: FlowPageExtensionCatalogRegistry,
  ) {}

  onModuleInit() {
    this.unregister = this.registry.register(this);
  }
  onModuleDestroy() {
    this.unregister?.();
  }

  async catalog(
    serverId: string,
    { expectedLockDigest, cursor, entryIds }: FlowPageExtensionCatalogQuery,
  ): Promise<FlowPageExtensionCatalog> {
    return this.desired.readCatalogSnapshot(async (manager) => {
      const wanted = entryIds && new Set(entryIds);
      const found: FlowPageExtensionCatalogItem[] = [];
      let page = await this.desired.nodeCatalog(serverId, expectedLockDigest, cursor, manager);
      for (;;) {
        found.push(...(await this.items(serverId, page, manager, wanted)));
        if (!page.nextCursor || (wanted ? found.length >= wanted.size : found.length > 0)) {
          return {
            generation: page.generation,
            lockDigest: page.lockDigest,
            target: page.target,
            entries: found,
            nextCursor: wanted ? null : page.nextCursor,
          };
        }
        page = await this.desired.nodeCatalog(serverId, page.lockDigest, page.nextCursor, manager);
      }
    });
  }

  private async items(
    serverId: string,
    page: ExtensionNodeCatalog,
    manager: EntityManager,
    wanted?: ReadonlySet<string>,
  ) {
    const candidates = page.entries.filter(
      (summary) =>
        isPageNodeCandidate(summary) &&
        (!wanted || wanted.has(summary.entryId)),
    );
    if (!candidates.length) return [];
    const { entries: selected } = await this.desired.selectedEntries(
      serverId,
      page.lockDigest,
      candidates.map((summary) => summary.entryId),
      manager,
    );
    const rows = new Map(selected.map((row) => [row.entry.id, row]));
    return candidates.flatMap((summary) => {
      const row = rows.get(summary.entryId);
      const item = row && pageNodeCatalogItem(summary, row);
      return item ? [item] : [];
    });
  }
}
