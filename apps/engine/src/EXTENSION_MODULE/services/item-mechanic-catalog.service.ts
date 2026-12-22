import { Injectable, NotFoundException, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  availableItemMechanicPresetTypes,
  defaultItemMechanicPreset,
  ITEM_PLACED_ROOTS,
  materializeItemMechanicPresets,
  type ItemInteractionBinding,
} from "@apeyron-engineering/shared-types";
import {
  ItemMechanicCatalogRegistry,
  type ItemPresetSelection,
} from "../../CORE_MODULE/services/item-mechanic-catalog.registry.ts";
import { compileExtensionGraph } from "../domain/graph/compile-extension-graph.ts";
import { ServerExtensionDesiredRepository } from "../database/repositories/server-extension-desired.repository.ts";
import { ExtensionReleaseRepository } from "../database/repositories/extension-release.repository.ts";
import { validateItemInteractionProgram } from "../../AUTHORING_MODULE/services/runtime-compilation/item-interaction-programs.ts";

@Injectable()
export class ItemMechanicCatalogService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly registry: ItemMechanicCatalogRegistry,
    private readonly releases: ExtensionReleaseRepository,
  ) {}
  onModuleInit() {
    this.unregister = this.registry.register(this);
  }
  onModuleDestroy() {
    this.unregister?.();
  }
  /** The platform catalogue's view of what is published (Sprint 183): public releases only, no tenant frame. */
  async publishedEntriesByTarget(targets: readonly string[]) {
    const byTarget = new Map<string, { extensionId: string; version: string; entryIds: string[] }[]>();
    for (const row of await this.releases.publicForTargets(targets)) {
      byTarget.set(row.target, [
        ...(byTarget.get(row.target) ?? []),
        { extensionId: row.extensionId, version: row.version, entryIds: row.manifest.entries.map((entry) => entry.id) },
      ]);
    }
    return byTarget;
  }
  async lockSelection(selection: ItemPresetSelection, manager?: EntityManager) {
    await this.desired.selectedEntries(selection.serverId, selection.lockDigest, [], manager);
  }
  async catalog(serverId: string, expectedLockDigest?: string) {
    const entries: { id: string; revision: number }[] = [];
    let page = await this.desired.nodeCatalog(serverId, expectedLockDigest);
    const lockDigest = page.lockDigest;
    for (;;) {
      entries.push(...page.entries.map((entry) => ({ id: entry.entryId, revision: entry.revision })));
      if (!page.nextCursor) break;
      page = await this.desired.nodeCatalog(serverId, lockDigest, page.nextCursor);
    }
    const types = availableItemMechanicPresetTypes(entries);
    // A complete identity list alone does not prove the selected descriptors accept this template.
    const supported: typeof types = [];
    for (const type of types) {
      const bindings = materializeItemMechanicPresets("custom:preset_preflight", [defaultItemMechanicPreset(type)]);
      if (!(await this.validatePrograms("custom:preset_preflight", bindings, { serverId, lockDigest })).length)
        supported.push(type);
    }
    return { types: supported, lockDigest };
  }

  async validatePrograms(itemKey: string, bindings: ItemInteractionBinding[], selection: ItemPresetSelection) {
    const diagnostics: { path: string; code: string; message: string }[] = [];
    const ids = [...new Set(bindings.flatMap((binding) => binding.program.nodes.map((node) => node.entryId)))];
    let selected: Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>> | null;
    try {
      selected = await this.desired.selectedEntries(selection.serverId, selection.lockDigest, ids);
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
      selected = null;
    }
    if (!selected || selected.unavailable.length)
      return [
        {
          path: "interactions",
          code: "item.preset-unavailable",
          message: "An item program needs extensions that are not available on the server.",
        },
      ];
    const entries = new Map(selected.entries.map((row) => [row.entry.id, row.entry]));
    for (const [index, binding] of bindings.entries()) {
      const result = compileExtensionGraph(binding.program, entries);
      diagnostics.push(
        ...result.diagnostics.map((issue) => ({
          ...issue,
          path: `interactions.${index}.${issue.path}`,
          message: "Mechanic configuration incompatible with the server's catalog.",
        })),
      );
      if (result.valid)
        diagnostics.push(
          ...validateItemInteractionProgram(
            {
              key: binding.id,
              label: binding.id,
              itemKey,
              bindingId: binding.id,
              consumeOne: binding.consumeOne,
              placed: binding.program.nodes.some((node) =>
                (ITEM_PLACED_ROOTS as readonly string[]).includes(node.entryId),
              ),
              graph: binding.program,
            },
            result.compiled,
            entries,
          ).map(() => ({
            path: `interactions.${index}`,
            code: "item.preset-program",
            message: "The program does not respect the item's activation and admission.",
          })),
        );
    }
    return diagnostics;
  }
}
