import { ItemMechanicCatalogRegistry, type ItemPresetSelection } from "engine/modules/core";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  validateItemBaseAttack,
  inspectItemBaseAttack,
  type ItemBaseAttack,
  recognizeItemMechanicPresets,
  replaceItemMechanicPresets,
  validateItemMechanicPresets,
  validateItemInteractions,
  type ItemInteractionBinding,
  type ItemMechanicPreset,
} from "@apeyron-engineering/shared-types";
import { ContentDefinitionRepository } from "engine/modules/authoring/database/repositories/content-definition.repository.ts";
import { OfficialCopyLock } from "./official-copy-lock.ts";

@Injectable()
export class ItemMechanicPresetService {
  constructor(
    private readonly catalogs: ItemMechanicCatalogRegistry,
    private readonly definitions: ContentDefinitionRepository,
    private readonly officialCopyLock: OfficialCopyLock,
  ) {}

  catalog(serverId: string, expectedLockDigest?: string) {
    return this.catalogs.catalog(serverId, expectedLockDigest);
  }

  async preflight(
    serverId: string,
    input: {
      presets: ItemMechanicPreset[];
      expectedExtensionLockDigest: string;
      itemId?: string;
      baseAttack?: ItemBaseAttack | null;
    },
  ) {
    // Resolve all tenant selectors before returning configuration diagnostics.
    const item = input.itemId ? await this.definitions.findById(input.itemId) : null;
    if (input.itemId && (!item || item.kind !== "item")) throw new NotFoundException("Item not found.");
    // An Official Copy's behaviours are locked: refused before any graph is compiled.
    this.officialCopyLock.assertNotOfficialCopy(item);
    const selection = { serverId, lockDigest: input.expectedExtensionLockDigest };
    const catalog = await this.catalog(serverId, selection.lockDigest);
    const diagnostics = validateItemMechanicPresets(input.presets);
    if (input.baseAttack !== undefined) {
      diagnostics.push(...validateItemBaseAttack(input.baseAttack));
      if (inspectItemBaseAttack(item?.body.dataComponents ?? {}).conflict)
        diagnostics.push({
          path: "baseAttack",
          code: "item.base-attack.conflict",
          message: "Advanced attack attributes are present: the existing configuration is kept.",
        });
    }
    if (!diagnostics.length)
      input.presets.forEach((preset, index) => {
        if (!catalog.types.includes(preset.type))
          diagnostics.push({
            path: `mechanicPresets.${index}`,
            code: "item.preset-unavailable",
            message: "Mechanic not available for this server. Remove it or refresh the catalog.",
          });
      });
    if (!diagnostics.length) {
      const itemKey = item?.key ?? "custom:preset_preflight";
      let bindings: ItemInteractionBinding[];
      try {
        bindings = replaceItemMechanicPresets(
          itemKey,
          (item?.body.interactions ?? []) as ItemInteractionBinding[],
          input.presets,
        );
      } catch {
        diagnostics.push({
          path: "mechanicPresets",
          code: "item.preset-conflict",
          message: "An existing configuration prevents adding this mechanic.",
        });
        bindings = [];
      }
      const bindingIssues = validateItemInteractions(bindings);
      if (!bindingIssues.length)
        bindingIssues.push(...(await this.catalogs.validatePrograms(itemKey, bindings, selection)));
      diagnostics.push(...this.presetPaths(bindingIssues, itemKey, bindings, input.presets));
    }
    await this.catalogs.lockSelection(selection);
    return { valid: diagnostics.length === 0, diagnostics, lockDigest: catalog.lockDigest };
  }

  async materialize(
    itemKey: string,
    existing: ItemInteractionBinding[],
    presets: ItemMechanicPreset[],
    selection: ItemPresetSelection,
  ) {
    const catalog = await this.catalog(selection.serverId, selection.lockDigest);
    const diagnostics = validateItemMechanicPresets(presets);
    if (!diagnostics.length)
      presets.forEach((preset, index) => {
        if (!catalog.types.includes(preset.type))
          diagnostics.push({
            path: `mechanicPresets.${index}`,
            code: "item.preset-unavailable",
            message: "Mechanic not available for this server.",
          });
      });
    if (diagnostics.length) this.refuse(diagnostics);
    let bindings: ItemInteractionBinding[];
    try {
      bindings = replaceItemMechanicPresets(itemKey, existing, presets);
    } catch {
      this.refuse([
        {
          path: "mechanicPresets",
          code: "item.preset-conflict",
          message: "The mechanic's identity is already taken by an existing program.",
        },
      ]);
    }
    const issues = validateItemInteractions(bindings!);
    if (!issues.length) issues.push(...(await this.catalogs.validatePrograms(itemKey, bindings!, selection)));
    if (issues.length) this.refuse(this.presetPaths(issues, itemKey, bindings!, presets));
    return bindings!;
  }

  private presetPaths(
    issues: { path: string; code: string; message: string }[],
    itemKey: string,
    bindings: ItemInteractionBinding[],
    presets: ItemMechanicPreset[],
  ) {
    const groups = recognizeItemMechanicPresets(bindings, itemKey);
    return issues.map((issue) => {
      const location = parseInteractionPath(issue.path);
      if (!location) return issue;
      const binding = bindings[location.index];
      const preset = binding ? groups.find((group) => group.bindingIds.includes(binding.id))?.preset : undefined;
      const index = preset ? presets.findIndex((entry) => entry.type === preset.type) : -1;
      return index < 0 ? issue : { ...issue, path: `presets.${index}${location.rest}` };
    });
  }

  private refuse(diagnostics: { path: string; code: string; message: string }[]): never {
    throw new BadRequestException({ message: "Check the mechanics configuration.", diagnostics });
  }
}

export function parseInteractionPath(path: string): { index: number; rest: string } | null {
  const match = /^interactions\.(\d+)(?!\d)(.*)$/.exec(path);
  return match ? { index: Number(match[1]), rest: match[2] ?? "" } : null;
}
