import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import { ExtensionResourceRegistry } from "engine/modules/core";
import { GraphPublicationRepository } from "engine/modules/authoring/database/repositories/graph-publication.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { captureFlowBook } from "./flow-book-capture.ts";
import { compiledQuestComponents } from "./quest-flow-compilation.ts";

const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

function rewardSummary(action: { nodeType: string; config: Record<string, unknown> }): string {
  if (action.nodeType === "action.quest-reward-item") {
    return `${action.config.amount ?? 1} × ${action.config.itemKey ?? "Item"}`;
  }
  return `${action.config.amount ?? 0} XP ${action.config.mode ?? "points"}`;
}

/** Named selections over authored rewards. No parallel reward definitions or editable receipt payloads. */
@Injectable()
export class ExtensionQuestRewardResourcesProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ExtensionResourceRegistry,
    private readonly graphs: GraphPublicationRepository,
    private readonly kinds: ContentKindRegistry,
  ) {}
  private async choices(serverId: string, manager?: EntityManager) {
    return (
      (await this.graphs.captureBook(
        serverId,
        (rows, storyNamespace) => {
          const captured = captureFlowBook(rows, this.kinds);
          if (captured.diagnostics.length) return [];
          return compiledQuestComponents(captured.flowBook)
            .flatMap((quest) => {
              const body = this.kinds.projectStored(quest.kind, quest.schemaVersion, quest.body).body;
              const plan = body.completionPlan as {
                actions: Array<{ key: string; nodeType: string; config: Record<string, unknown> }>;
              };
              return plan.actions
                .filter((action) =>
                  ["action.quest-reward-item", "action.quest-reward-experience"].includes(action.nodeType),
                )
                .map((action) => ({
                  key: `reward:${hash([quest.key, action.key])}`,
                  label: `${String(body.title ?? quest.key)} — ${rewardSummary(action)}`.slice(0, 160),
                  hash: hash({ questKey: quest.key, storyNamespace, action }),
                }));
            })
            .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        },
        manager,
        true,
      )) ?? []
    );
  }
  onModuleInit() {
    this.unregister = this.registry.register("theatron:quest-reward", {
      resolve: async (serverId, keys) =>
        new Set((await this.choices(serverId)).filter((row) => keys.includes(row.key)).map((row) => row.key)),
      catalog: async (serverId, query) =>
        (await this.choices(serverId))
          .filter(
            (row) =>
              (!query.keys || query.keys.includes(row.key)) &&
              (!query.after || row.key > query.after) &&
              (!query.search || row.label.toLowerCase().includes(query.search.toLowerCase())),
          )
          .slice(0, query.limit)
          .map(({ key, label }) => ({ key, label })),
      freeze: async (serverId, keys, manager) =>
        new Map(
          (await this.choices(serverId, manager))
            .filter((row) => keys.includes(row.key))
            .map((row) => [row.key, row.hash]),
        ),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
