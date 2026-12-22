import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { createHash } from "node:crypto";
import { canonicalJson, CONTENT_KIND, type FlowBookBody, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { GraphPublicationRepository } from "engine/modules/authoring/database/repositories/graph-publication.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { captureFlowBook } from "./flow-book-capture.ts";
import { compiledQuestComponents } from "./quest-flow-compilation.ts";

/** Quests belong to authored Flow Pages, never to a parallel writable component catalog. */
@Injectable()
export class ExtensionQuestResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly graphs: GraphPublicationRepository,
    private readonly kinds: ContentKindRegistry,
  ) {}

  onModuleInit() {
    const choices = (serverId: string) =>
      this.graphs.captureBook(serverId, (rows) => {
        const books = rows.filter((row) => row.kind === CONTENT_KIND.FLOW_BOOK && row.key === "server:flow-book");
        const [flowBook] = books;
        if (books.length !== 1 || !flowBook) return [];
        const book = flowBook.body as unknown as FlowBookBody;
        const members = new Set(book.pages.map((page) => page.id));
        const found = new Map<string, string>();
        const duplicates = new Set<string>();
        for (const row of rows.filter((row) => row.kind === CONTENT_KIND.FLOW_PAGE)) {
          const page = row.body as unknown as FlowPageBody;
          if (!members.has(page.pageId) || row.key !== `flow-page:${page.pageId}`) continue;
          for (const node of page.nodes.filter((node) => node.nodeType === "quest")) {
            const key = node.config.questKey,
              label = node.config.title;
            if (typeof key !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(key))
              continue;
            if (found.has(key)) duplicates.add(key);
            found.set(key, typeof label === "string" && label.trim() ? [...label.trim()].slice(0, 160).join("") : key);
          }
        }
        return [...found]
          .filter(([key]) => !duplicates.has(key))
          .map(([key, label]) => ({ key, label }))
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      });
    this.unregister = this.registry.register("theatron:quest", {
      resolve: async (serverId, keys) =>
        new Set(((await choices(serverId)) ?? []).filter((row) => keys.includes(row.key)).map((row) => row.key)),
      catalog: async (serverId, query) =>
        ((await choices(serverId)) ?? [])
          .filter(
            (row) =>
              (!query.keys || query.keys.includes(row.key)) &&
              (!query.after || row.key > query.after) &&
              (!query.search || `${row.label} ${row.key}`.toLowerCase().includes(query.search.toLowerCase())),
          )
          .slice(0, query.limit),
      freeze: async (serverId, keys, manager) =>
        (await this.graphs.captureBook(
          serverId,
          (rows, storyNamespace) => {
            const captured = captureFlowBook(rows, this.kinds);
            if (captured.diagnostics.length) throw new Error("Quest references require a valid Flow Book");
            return new Map(
              compiledQuestComponents(captured.flowBook)
                .filter((quest) => keys.includes(quest.key))
                .map((quest) => {
                  const body = this.kinds.projectStored(quest.kind, quest.schemaVersion, quest.body).body;
                  const value = { key: quest.key, schemaVersion: quest.schemaVersion, storyNamespace, body };
                  return [quest.key, createHash("sha256").update(canonicalJson(value)).digest("hex")];
                }),
            );
          },
          manager,
        )) ?? new Map(),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
