import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import { createHash } from "node:crypto";
import { ExtensionResourceRegistry } from "../../CORE_MODULE/services/extension-resource.registry.ts";
import { GraphPublicationRepository } from "../database/repositories/graph-publication.repository.ts";
import { authoredConversations } from "./runtime-compilation/conversations.ts";

/** Dialogue identity is independent of the dedicated editor's node layout and presentation. */
@Injectable()
export class ExtensionConversationResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly graphs: GraphPublicationRepository,
  ) {}
  onModuleInit() {
    this.unregister = this.registry.register("theatron:conversation", {
      catalog: (server, query) =>
        this.graphs.captureDialogues(server, (rows) =>
          [...authoredConversations(rows).values()]
            .filter(
              (row) =>
                (!query.keys || query.keys.includes(row.id)) &&
                (!query.after || row.id > query.after) &&
                (!query.search || `${row.id} ${row.title}`.toLowerCase().includes(query.search.toLowerCase())),
            )
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
            .slice(0, query.limit)
            .map((row) => ({ key: row.id, label: row.title })),
        ),
      resolve: (server, keys) =>
        this.graphs.captureDialogues(server, (rows) => {
          const conversations = authoredConversations(rows);
          return new Set(keys.filter((key) => conversations.has(key)));
        }),
      freeze: (server, keys, manager) =>
        this.graphs.captureDialogues(
          server,
          (rows) => {
            const conversations = authoredConversations(rows);
            return new Map(
              keys
                .filter((key) => conversations.has(key))
                .map((key) => [
                  key,
                  createHash("sha256")
                    .update(canonicalJson({ id: key }))
                    .digest("hex"),
                ]),
            );
          },
          manager,
        ),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
