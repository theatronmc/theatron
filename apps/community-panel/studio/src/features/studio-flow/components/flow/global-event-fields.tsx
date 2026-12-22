"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";
import { QuestEntityPicker } from "@/features/studio-flow/components/quests/quest-entity-picker";
import { QuestPlacementPicker } from "@/features/studio-flow/components/quests/quest-placement-picker";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { MINECRAFT_BLOCK_KEYS, minecraftBlockName } from "@/config/minecraft/minecraft-blocks";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { FlowSelect } from "./flow-select";
import { globalGameplayEventDescriptor } from "@apeyron-engineering/shared-types";
import type { FlowPageBody } from "@apeyron-engineering/shared-types";
import { FlowItemSelect, FlowResourceSelect } from "./flow-inspector-controls";
import { useFlowNodeText } from "./flow-node-text";

export type FlowEventFieldsT = ReturnType<typeof useTranslations<"FlowInspectorEvents">>;

export function blockInteractionOptions(t: FlowEventFieldsT) {
  return [
    { value: "right-click", label: t("rightClick") },
    { value: "left-click", label: t("leftClick") },
  ] as const;
}

export function buildBlockPickerItems(currentValue: string, t: FlowEventFieldsT): ComboboxItem[] {
  const items: ComboboxItem[] = MINECRAFT_BLOCK_KEYS.map((key) => ({
    value: `minecraft:${key}`,
    label: minecraftBlockName(key),
    keywords: [key, `minecraft:${key}`],
  }));
  if (currentValue && !items.some((item) => item.value === currentValue)) {
    items.unshift({
      value: currentValue,
      label: minecraftBlockName(currentValue.replace(/^minecraft:/, "")),
      group: t("needsReplacing"),
      keywords: [currentValue],
    });
  }
  return items;
}

export function BlockPickerOption({ item, compact = false }: Readonly<{ item: ComboboxItem; compact?: boolean }>) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <MinecraftItemIcon itemKey={item.value} className={compact ? "size-4 shrink-0" : "size-6 shrink-0"} />
      <span className="truncate">{item.label}</span>
    </span>
  );
}

/** Semantic filters for global events. An empty filter matches every value. */
export function GlobalEventFields(props: Readonly<Parameters<typeof EventFilterFields>[0]>) {
  const t = useTranslations("FlowInspectorEvents");
  const descriptor = globalGameplayEventDescriptor(props.nodeType);
  const filters = descriptor?.filters ?? [];
  const filtered = filters.some(
    (filter) => props.config[filter.configKey] !== null && props.config[filter.configKey] !== undefined,
  );
  return (
    <div className="space-y-3">
      {filtered ? (
        <button
          type="button"
          className="text-primary text-xs"
          onClick={() =>
            props.onChange({
              ...props.config,
              ...Object.fromEntries(filters.map((filter) => [filter.configKey, null])),
            })
          }
        >
          {t("removeAllFilters")}
        </button>
      ) : null}
      <EventFilterFields {...props} />
    </div>
  );
}

function EventFilterFields({
  nodeType,
  config,
  resources,
  compositionId,
  serverId,
  pages = [],
  onChange,
}: Readonly<{
  nodeType: string;
  config: Record<string, unknown>;
  resources: StoryAuthoringResource[];
  compositionId?: string;
  serverId?: string;
  pages?: FlowPageBody[];
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const t = useTranslations("FlowInspectorEvents");
  const { kindLabel } = useFlowNodeText();
  if (!nodeType.startsWith("event.")) return null;

  if (
    ["event.block-break", "event.block-place", "event.block-interaction", "event.projectile-hit-block"].includes(
      nodeType,
    )
  ) {
    const blockKey = String(config.blockKey ?? "");
    return (
      <section className="space-y-3" aria-label={t("filterOf", { name: nodeType })}>
        <label className="grid gap-1 text-xs font-medium">
          {t("blockType")}
          <Combobox
            items={buildBlockPickerItems(blockKey, t)}
            value={blockKey}
            onValueChange={(value) => onChange({ ...config, blockKey: value || null })}
            ariaLabel={t("blockType")}
            placeholder={t("anyBlock")}
            searchPlaceholder={t("searchBlocks")}
            emptyMessage={t("noBlocks")}
            renderItem={(item) => <BlockPickerOption item={item} />}
            renderSelectedItem={(item) => <BlockPickerOption item={item} compact />}
          />
        </label>
        {nodeType === "event.block-interaction" ? (
          <label className="grid gap-1 text-xs font-medium">
            {t("interaction")}
            <FlowSelect
              ariaLabel={t("interactionType")}
              value={String(config.interaction ?? "")}
              placeholder={t("anyInteraction")}
              options={blockInteractionOptions(t)}
              onValueChange={(interaction) => onChange({ ...config, interaction: interaction || null })}
            />
          </label>
        ) : null}
      </section>
    );
  }

  if (nodeType === "event.entity-kill")
    return (
      <section className="space-y-3" aria-label={t("entityKillFilter")}>
        <label className="grid gap-1 text-xs font-medium">
          {t("entityType")}
          <QuestEntityPicker
            value={String(config.entityType ?? "")}
            onValueChange={(entityType) => onChange({ ...config, entityType: entityType || undefined })}
          />
        </label>
      </section>
    );

  if (nodeType === "event.item-pickup")
    return (
      <section className="space-y-3" aria-label={t("itemPickupFilter")}>
        <FlowItemSelect
          serverId={serverId}
          value={String(config.itemKey ?? "")}
          onChange={(itemKey) => onChange({ ...config, itemKey: itemKey || null })}
        />
        <div className="grid gap-2">
          <span className="text-xs font-medium">{t("amountOptional")}</span>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
            <FlowSelect
              ariaLabel={t("amountOperator")}
              value={
                typeof config.amount === "object" && config.amount
                  ? String((config.amount as Record<string, unknown>).operator ?? "gte")
                  : "gte"
              }
              options={[
                { value: "eq", label: t("equalTo") },
                { value: "gte", label: t("atLeast") },
                { value: "lte", label: t("atMost") },
              ]}
              onValueChange={(operator) =>
                onChange({
                  ...config,
                  amount: {
                    operator,
                    value:
                      typeof config.amount === "object" && config.amount
                        ? Number((config.amount as Record<string, unknown>).value ?? 1)
                        : 1,
                  },
                })
              }
            />
            <Input
              aria-label={t("amountValue")}
              type="number"
              min={1}
              max={64}
              value={
                typeof config.amount === "object" && config.amount
                  ? String((config.amount as Record<string, unknown>).value ?? "")
                  : ""
              }
              onChange={(event) =>
                onChange({
                  ...config,
                  amount: event.currentTarget.value
                    ? {
                        operator:
                          typeof config.amount === "object" && config.amount
                            ? String((config.amount as Record<string, unknown>).operator ?? "gte")
                            : "gte",
                        value: Number(event.currentTarget.value),
                      }
                    : undefined,
                })
              }
            />
          </div>
        </div>
      </section>
    );

  if (nodeType === "event.npc-interaction")
    return (
      <section className="space-y-3" aria-label={t("npcInteractionFilter")}>
        <QuestPlacementPicker
          compositionId={compositionId}
          serverId={serverId ?? ""}
          kind="npc"
          value={String(config.npcKey ?? "")}
          onValueChange={(npcKey) => onChange({ ...config, npcKey: npcKey || undefined })}
        />
      </section>
    );

  if (nodeType === "event.region-enter" || nodeType === "event.region-exit")
    return (
      <section className="space-y-3" aria-label={t("regionFilter")}>
        <QuestPlacementPicker
          compositionId={compositionId}
          serverId={serverId ?? ""}
          kind="region"
          value={String(config.regionKey ?? "")}
          onValueChange={(regionKey) => onChange({ ...config, regionKey: regionKey || undefined })}
        />
      </section>
    );

  if (nodeType === "event.variable-changed") {
    const variables = resources.filter((resource) => resource.kind === "variable");
    return (
      <section className="space-y-3" aria-label={t("variableChangeFilter")}>
        <label className="grid gap-1 text-xs font-medium">
          {t("variable")}
          <Combobox
            ariaLabel={t("eventVariable")}
            value={String(config.variableKey ?? "")}
            placeholder={t("allVariables")}
            items={variables.map((resource) => ({ value: resource.key, label: resource.label }))}
            searchPlaceholder={t("searchVariables")}
            onValueChange={(variableKey) => onChange({ ...config, variableKey: variableKey || undefined })}
          />
        </label>
      </section>
    );
  }

  const descriptor = globalGameplayEventDescriptor(nodeType);
  if (descriptor && descriptor.filters.length > 0)
    return (
      <section className="space-y-3" aria-label={t("filterOf", { name: kindLabel(nodeType, descriptor.label) })}>
        {descriptor.filters.map((filter) => {
          const value = String(config[filter.configKey] ?? "");
          const update = (next: string) => onChange({ ...config, [filter.configKey]: next || null });
          if (filter.valueType === "item-key")
            return <FlowItemSelect key={filter.configKey} serverId={serverId} value={value} onChange={update} />;
          if (filter.valueType === "npc-key")
            return (
              <QuestPlacementPicker
                key={filter.configKey}
                compositionId={compositionId}
                serverId={serverId ?? ""}
                kind="npc"
                value={value}
                onValueChange={update}
              />
            );
          if (filter.valueType === "entity-type")
            return (
              <div key={filter.configKey} className="space-y-2">
                <p className="text-xs font-medium">{t("entityType")}</p>
                <QuestEntityPicker value={value} onValueChange={update} />
              </div>
            );
          const quest = filter.configKey === "questKey";
          if (quest || filter.configKey === "objectiveKey") {
            const options = pages.flatMap((page) =>
              page.nodes
                .filter((node) => (quest ? node.nodeType === "quest" : node.nodeType.startsWith("objective.")))
                .flatMap((node) => {
                  const key = node.config[quest ? "questKey" : "key"];
                  if (typeof key !== "string" || key.endsWith(":unassigned")) return [];
                  const owner = page.nodes.find((entry) => entry.id === node.config.questRef);
                  return [
                    {
                      value: key,
                      label: String(node.config[quest ? "title" : "name"] || node.config.label || t("untitled")),
                      group: quest ? t("quest") : String(owner?.config.title || t("objectives")),
                    },
                  ];
                }),
            );
            return (
              <FlowResourceSelect
                key={filter.configKey}
                label={quest ? t("quest") : t("objective")}
                value={value}
                options={options}
                onChange={update}
                emptyLabel={quest ? t("anyQuest") : t("anyObjective")}
              />
            );
          }
          return (
            <p key={filter.configKey} role="alert" className="text-destructive-text text-xs">
              {t("needsEditorUpdate")}
            </p>
          );
        })}
      </section>
    );

  return descriptor ? <p className="text-muted-foreground text-sm">{t("noSettings")}</p> : null;
}

export function isGlobalGameplayEventNode(nodeType: string): boolean {
  return (
    !!globalGameplayEventDescriptor(nodeType) ||
    [
      "event.player-join",
      "event.player-respawn",
      "event.block-break",
      "event.block-place",
      "event.block-interaction",
      "event.entity-kill",
      "event.item-pickup",
      "event.npc-interaction",
      "event.region-enter",
      "event.region-exit",
      "event.variable-changed",
    ].includes(nodeType)
  );
}
