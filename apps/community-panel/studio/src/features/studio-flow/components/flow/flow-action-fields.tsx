"use client";

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  flowTextReferenceIssues,
  GLOBAL_FLOW_VALUE_CONTEXT_KEYS,
  isFlowValueRef,
  NPC_ACTION_OPERATIONS,
  storyTextIssues,
  VANILLA_FLOW_SOUND_KEYS_SET,
} from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import { NpcGestureFields } from "./npc-gesture-fields";
import { npcOperationLabel } from "./flow-editor-presentation";
import { FlowSelect } from "./flow-select";
import {
  FlowItemSelect,
  FlowNumberField,
  FlowRepeatability,
  FlowResourceSelect,
  InspectorField,
} from "./flow-inspector-controls";
import { MINECRAFT_EFFECT_KEYS, effectLabelIt, soundLabelIt } from "./flow-registry-labels";
import { useFlowNodeText } from "./flow-node-text";
import { FlowDestinationSelect } from "./flow-destination-select";
import { FlowValueField, type FlowEventValue, type FlowStoryValue } from "./flow-value-field";
import type { FlowPlayerAvailability } from "./flow-inspector-presentation";
import { FLOW_DIRECTION_PRESETS, flowDirectionPreset } from "./flow-direction-presets";

export const FLOW_PARTICLES = [
  { value: "FLAME", key: "flame" },
  { value: "SMOKE", key: "smoke" },
  { value: "HEART", key: "heart" },
  { value: "CLOUD", key: "cloud" },
  { value: "PORTAL", key: "portal" },
  { value: "CRIT", key: "crit" },
  { value: "END_ROD", key: "endRod" },
  { value: "ELECTRIC_SPARK", key: "electricSpark" },
] as const;
export const FLOW_PROJECTILES = [
  { value: "arrow", key: "arrow" },
  { value: "egg", key: "egg" },
  { value: "ender_pearl", key: "enderPearl" },
  { value: "snowball", key: "snowball" },
] as const;

export function FlowActionFields({
  nodeType,
  config,
  eventReferences = [],
  eventValues = [],
  contextKeys = [],
  compositionId,
  serverId,
  storyResources = [],
  playerAvailability = "required",
  onChange,
}: {
  nodeType: string;
  config: Record<string, unknown>;
  eventReferences?: string[];
  eventValues?: FlowEventValue[];
  compositionId?: string;
  serverId?: string;
  contextKeys?: readonly string[];
  storyResources?: Array<{ kind: string; key: string; label: string; scope?: string; body?: Record<string, unknown> }>;
  playerAvailability?: FlowPlayerAvailability;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const t = useTranslations("FlowInspectorActions");
  const { t: nodesT } = useFlowNodeText();
  const directionOptions = FLOW_DIRECTION_PRESETS.map((preset) => ({
    value: preset.value,
    label: nodesT(`directions.${preset.value}`),
  }));
  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value });
  const storyValues: FlowStoryValue[] = storyResources
    .filter((resource) => resource.kind === "variable")
    .map((resource) => ({
      key: resource.key,
      label: resource.label,
      valueType:
        resource.body?.type === "boolean"
          ? "boolean"
          : resource.body?.type === "integer"
            ? "integer"
            : resource.body?.type === "decimal"
              ? "number"
              : "string",
      scope: resource.scope ?? String(resource.body?.scope ?? ""),
      example: resource.body?.initialValue === undefined ? undefined : String(resource.body.initialValue),
    }));
  const field = (key: string, children: (value: unknown, onChange: (value: unknown) => void) => ReactNode) =>
    children(config[key], (value) => set(key, value));
  const number = (key: string, label: string, min: number, max: number, step = 1, scale = 1, offset = 0) => {
    const value = config[key];
    const dynamic = isFlowValueRef(value) && value.kind !== "literal";
    const expected =
      step < 1 || ["amount", "count", "durationSeconds", "amplifier"].includes(key) === false
        ? ("number" as const)
        : ("integer" as const);
    return (
      <div key={key}>
        <FlowValueField
          label={label}
          value={value}
          expected={expected}
          eventValues={eventValues}
          storyValues={storyValues}
          playerAvailability={playerAvailability}
          onChange={(next) => set(key, next)}
        >
          {(current, update) => (
            <FlowNumberField
              label={label}
              value={typeof current === "number" ? (current + offset) / scale : undefined}
              min={min}
              max={max}
              step={step}
              allowEmpty={dynamic}
              onChange={(next) => update(next === undefined ? undefined : next * scale - offset)}
            />
          )}
        </FlowValueField>
      </div>
    );
  };
  const registry = (key: string, label: string, options: readonly { value: string; label: string }[]) =>
    field(key, (value, update) => (
      <FlowResourceSelect
        label={label}
        value={typeof value === "string" ? value : ""}
        options={[...options]}
        onChange={update}
      />
    ));
  if (nodeType === "action.variable-set" || nodeType.startsWith("action.quest-reward-")) return null;
  const npcOperations = (NPC_ACTION_OPERATIONS as Record<string, readonly string[]>)[nodeType];
  const npcOperation = String(config.operation ?? npcOperations?.[0] ?? "");
  const advancedAction = ![
    "action.command",
    "action.message",
    "action.player-actionbar",
    "action.player-title",
    "action.player-give-item",
    "action.player-take-item",
    "action.player-give-experience",
    "action.player-teleport",
    "action.player-effect",
    "action.player-sound",
    "action.particle",
    "action.damage",
    "action.heal",
    "action.knockback",
    "action.velocity",
    "action.projectile",
    "action.visual-lightning",
    "action.player-checkpoint",
    "action.open-gui",
    "action.npc-presence",
    "action.npc-movement",
    "action.npc-animation",
    "action.npc-combat",
    "action.npc-gesture",
    "action.conversation",
  ].includes(nodeType);
  const textKey = nodeType === "action.command" ? "command" : nodeType === "action.player-title" ? "title" : "message";
  return (
    <section className="space-y-4" aria-label={t("section")}>
      {["action.command", "action.message", "action.player-actionbar", "action.player-title"].includes(nodeType) ? (
        <>
          <FlowTextField
            label={
              nodeType === "action.command"
                ? t("command")
                : nodeType === "action.player-title"
                  ? t("title")
                  : nodeType === "action.player-actionbar"
                    ? t("actionBarText")
                    : t("message")
            }
            value={String(config[textKey] ?? "")}
            command={nodeType === "action.command"}
            events={eventValues}
            eventReferences={eventReferences}
            contextKeys={contextKeys}
            storyVariables={storyValues}
            playerAvailability={playerAvailability}
            onChange={(value) => set(textKey, value)}
          />
          {nodeType === "action.player-title" ? (
            <FlowTextField
              label={t("subtitle")}
              optional
              value={String(config.subtitle ?? "")}
              events={eventValues}
              eventReferences={eventReferences}
              contextKeys={contextKeys}
              storyVariables={storyValues}
              playerAvailability={playerAvailability}
              onChange={(value) => set("subtitle", value)}
            />
          ) : null}
          {nodeType === "action.command" ? (
            <>
              <InspectorField label={t("runAs")}>
                <FlowSelect
                  ariaLabel={t("runAs")}
                  value={String(config.executeAs ?? "server")}
                  options={[
                    { value: "server", label: t("runAsServer") },
                    { value: "player", label: t("runAsPlayer") },
                  ]}
                  onValueChange={(value) => set("executeAs", value)}
                />
              </InspectorField>
              {config.executeAs === "player" && playerAvailability !== "required" ? (
                <p role="alert" className="text-status-warning text-xs">
                  {t("runAsPlayerNeedsPlayer")}
                </p>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {["action.player-give-item", "action.player-take-item"].includes(nodeType) ? (
        <>
          {field("itemKey", (value, update) => (
            <FlowItemSelect value={typeof value === "string" ? value : ""} serverId={serverId} onChange={update} />
          ))}
          {number("amount", t("amount"), 1, 64)}
        </>
      ) : null}
      {nodeType === "action.player-give-experience" ? (
        <>
          <InspectorField label={t("experienceType")}>
            <FlowSelect
              ariaLabel={t("experienceType")}
              value={String(config.mode ?? "points")}
              options={[
                { value: "points", label: t("experiencePoints") },
                { value: "levels", label: t("experienceLevels") },
              ]}
              onValueChange={(mode) =>
                onChange({
                  ...config,
                  mode,
                  amount:
                    typeof config.amount === "number"
                      ? Math.min(config.amount, mode === "levels" ? 100 : 10000)
                      : config.amount,
                })
              }
            />
          </InspectorField>
          {number("amount", t("amount"), 1, config.mode === "levels" ? 100 : 10000)}
        </>
      ) : null}
      {["action.player-give-item", "action.player-give-experience"].includes(nodeType) ? (
        <FlowRepeatability value={config.rewardPolicy} onChange={(value) => set("rewardPolicy", value)} />
      ) : null}
      {nodeType === "action.player-teleport" ? (
        <FlowDestinationSelect
          compositionId={compositionId}
          value={config.destination}
          onChange={(value) => set("destination", value)}
        />
      ) : null}
      {nodeType === "action.player-checkpoint" ? (
        <InspectorField label={t("checkpoint")}>
          <Input
            aria-label={t("checkpoint")}
            value={String(config.pointKey ?? "")}
            placeholder="point:checkpoint"
            onChange={(event) => set("pointKey", event.currentTarget.value)}
          />
        </InspectorField>
      ) : null}
      {nodeType === "action.open-gui" ? (
        <InspectorField label={t("gui")}>
          <Input
            aria-label={t("gui")}
            value={String(config.guiRef ?? "")}
            placeholder="gui:menu"
            onChange={(event) => set("guiRef", event.currentTarget.value)}
          />
        </InspectorField>
      ) : null}
      {nodeType === "action.player-effect" ? (
        <>
          {registry(
            "effectKey",
            t("effect"),
            MINECRAFT_EFFECT_KEYS.map((value) => ({ value, label: effectLabelIt(value, nodesT) })),
          )}
          {number("durationSeconds", t("durationSeconds"), 1, 86400)}
          {number("amplifier", t("effectLevel"), 1, 5, 1, 1, 1)}
          <FlowSelect
            ariaLabel={t("effectParticles")}
            value={String(config.particles ?? true)}
            options={[
              { value: "true", label: t("particlesVisible") },
              { value: "false", label: t("particlesHidden") },
            ]}
            onValueChange={(value) => set("particles", value === "true")}
          />
        </>
      ) : null}
      {nodeType === "action.player-sound" ? (
        <>
          {registry(
            "soundKey",
            t("sound"),
            [...VANILLA_FLOW_SOUND_KEYS_SET].map((value) => ({ value, label: soundLabelIt(value) })),
          )}
          {number("volume", t("volume"), 0, 16, 0.1)}
          {number("pitch", t("pitch"), 0.5, 2, 0.1)}
        </>
      ) : null}
      {nodeType === "action.particle" ? (
        <>
          {registry(
            "particle",
            t("particle"),
            FLOW_PARTICLES.map((option) => ({ value: option.value, label: t(`particles.${option.key}`) })),
          )}
          {number("count", t("particleCount"), 1, 4096)}
        </>
      ) : null}
      {nodeType === "action.damage" || nodeType === "action.heal"
        ? number(
            "amount",
            nodeType === "action.damage" ? t("damageHearts") : t("healingHearts"),
            0.0005,
            50000,
            0.0005,
            2,
          )
        : null}
      {nodeType === "action.knockback" || nodeType === "action.velocity" ? (
        <>
          <InspectorField label={t("direction")}>
            <FlowSelect
              ariaLabel={t("direction")}
              value={flowDirectionPreset(config)?.value ?? "custom"}
              options={
                flowDirectionPreset(config)
                  ? directionOptions
                  : [{ value: "custom", label: nodesT("customDirection"), disabled: true }, ...directionOptions]
              }
              onValueChange={(direction) => {
                const preset = FLOW_DIRECTION_PRESETS.find((option) => option.value === direction);
                if (preset) onChange({ ...config, x: preset.x, y: preset.y, z: preset.z });
              }}
            />
          </InspectorField>
          {number("x", t("directionX"), -100, 100, 0.1)}
          {number("y", t("directionY"), -100, 100, 0.1)}
          {number("z", t("directionZ"), -100, 100, 0.1)}
        </>
      ) : null}
      {nodeType === "action.projectile"
        ? registry(
            "projectile",
            t("projectile"),
            FLOW_PROJECTILES.map((option) => ({
              value: config.projectile === "minecraft:" + option.value ? "minecraft:" + option.value : option.value,
              label: t(`projectiles.${option.key}`),
            })),
          )
        : null}
      {nodeType === "action.visual-lightning" ? (
        <p className="text-muted-foreground text-sm">{t("noSettings")}</p>
      ) : null}
      {npcOperations ? (
        <>
          <InspectorField label={nodeType === "action.npc-animation" ? t("animation") : t("operation")}>
            <FlowSelect
              ariaLabel={nodeType === "action.npc-animation" ? t("animation") : t("operation")}
              value={npcOperation}
              options={npcOperations.map((value) => ({ value, label: npcOperationLabel(value, nodesT) }))}
              onValueChange={(operation) =>
                onChange({
                  ...(config.label === undefined ? {} : { label: config.label }),
                  operation,
                  ...(nodeType === "action.npc-combat" && operation === "attack-player"
                    ? { chaseDistance: typeof config.chaseDistance === "number" ? config.chaseDistance : 32 }
                    : {}),
                })
              }
            />
          </InspectorField>
          {nodeType === "action.npc-presence" && npcOperation === "rename" ? (
            <InspectorField label={t("newName")}>
              <Input
                aria-label={t("newName")}
                maxLength={64}
                value={String(config.name ?? "")}
                onChange={(event) => set("name", event.currentTarget.value)}
              />
            </InspectorField>
          ) : null}
          {nodeType === "action.npc-movement" && npcOperation === "teleport" ? (
            <FlowDestinationSelect
              compositionId={compositionId}
              value={config.destination}
              onChange={(value) => set("destination", value)}
            />
          ) : null}
          {nodeType === "action.npc-combat" && npcOperation === "attack-player" ? (
            <FlowNumberField
              label={t("chaseDistance")}
              value={typeof config.chaseDistance === "number" ? config.chaseDistance : undefined}
              min={4}
              max={64}
              step={1}
              onChange={(value) => set("chaseDistance", value)}
            />
          ) : null}
        </>
      ) : null}
      {nodeType === "action.npc-gesture" ? (
        <FlowNodeLockGate nodeType={nodeType}>
          <NpcGestureFields config={config} onChange={onChange} />
        </FlowNodeLockGate>
      ) : null}
      {advancedAction ? <FlowAdvancedActionConfig config={config} onChange={onChange} /> : null}
    </section>
  );
}

function FlowAdvancedActionConfig({
  config,
  onChange,
}: {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const t = useTranslations("FlowInspectorActions");
  const serialized = JSON.stringify(config, null, 2);
  const lastSerialized = useRef(serialized);
  const [draft, setDraft] = useState(serialized);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (serialized === lastSerialized.current) return;
    lastSerialized.current = serialized;
    setDraft(serialized);
    setError(null);
  }, [serialized]);
  return (
    <InspectorField label={t("advancedSettings")}>
      <Textarea
        aria-label={t("advancedSettingsJson")}
        rows={8}
        value={draft}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setDraft(value);
          try {
            const parsed: unknown = JSON.parse(value);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
            const next = parsed as Record<string, unknown>;
            lastSerialized.current = JSON.stringify(next, null, 2);
            setError(null);
            onChange(next);
          } catch {
            setError(t("invalidJson"));
          }
        }}
      />
      {error ? (
        <span role="alert" className="text-destructive-text text-xs">
          {error}
        </span>
      ) : (
        <span className="text-muted-foreground text-xs">{t("keptForCompatibility")}</span>
      )}
    </InspectorField>
  );
}

export function flowTextChips(contextKeys: readonly string[] = []): Array<{ value: string }> {
  return [{ value: "{player}" }, ...(contextKeys.includes("npc") ? [{ value: "{npc}" }] : [])];
}

export function flowTextContext(contextKeys: readonly string[] = [], eventKeys: readonly string[] = []): string[] {
  return [...GLOBAL_FLOW_VALUE_CONTEXT_KEYS, ...contextKeys, ...eventKeys.map((key) => "event." + key)];
}

function FlowTextField({
  label,
  value,
  command = false,
  optional = false,
  events,
  eventReferences,
  contextKeys = [],
  storyVariables = [],
  playerAvailability = "required",
  onChange,
}: {
  label: string;
  value: string;
  command?: boolean;
  optional?: boolean;
  events: FlowEventValue[];
  eventReferences: string[];
  contextKeys?: readonly string[];
  storyVariables?: FlowStoryValue[];
  playerAvailability?: FlowPlayerAvailability;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("FlowInspectorActions");
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chips = flowTextChips(contextKeys);
  const eventKeys = [...events.map((event) => event.key), ...eventReferences.map((ref) => ref.slice(7, -1))];
  const context = flowTextContext(contextKeys, eventKeys);
  const examples: Record<string, string> = {
    "{player}": t("samplePlayer"),
    "{player.name}": "Alex",
    "{world}": "world",
    "{player.uuid}": "uuid",
    "{player_uuid}": "uuid",
    "{x}": "0",
    "{y}": "64",
    "{z}": "0",
    ...Object.fromEntries(contextKeys.map((key) => ["{" + key + "}", key === "npc" ? t("sampleNpc") : key])),
    ...Object.fromEntries(events.map((event) => ["{event." + event.key + "}", event.example ?? t("sampleValue")])),
    ...Object.fromEntries(
      storyVariables.map((variable) => ["{variable:" + variable.key + "}", variable.example ?? t("sampleValue")]),
    ),
  };
  const insert = (token: string) => {
    const field = command ? inputRef.current : textareaRef.current;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? start;
    const next = value.slice(0, start) + token + value.slice(end);
    if (next.length > 4096) return;
    onChange(next);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const drop = (event: DragEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const token = event.dataTransfer.getData("text/plain");
    if (!chips.some((chip) => chip.value === token)) return;
    event.preventDefault();
    event.stopPropagation();
    insert(token);
  };
  const invalid = !value
    ? !optional
    : storyTextIssues(value, context).length === 0 &&
      flowTextReferenceIssues(value, [...GLOBAL_FLOW_VALUE_CONTEXT_KEYS, ...contextKeys], eventKeys).length > 0;
  return (
    <InspectorField label={label}>
      {command ? (
        <StoryTextField
          ref={inputRef}
          context={context}
          aria-label={label}
          value={value}
          maxLength={4096}
          placeholder="give {player} minecraft:diamond"
          onChange={(event) => onChange(event.currentTarget.value)}
          onDrop={drop}
          onDragOver={(event) => event.preventDefault()}
        />
      ) : (
        <StoryTextField
          multiline
          ref={textareaRef}
          context={context}
          aria-label={label}
          value={value}
          maxLength={4096}
          rows={3}
          placeholder={t("textPlaceholder")}
          onChange={(event) => onChange(event.currentTarget.value)}
          onDrop={drop}
          onDragOver={(event) => event.preventDefault()}
        />
      )}
      <div className="space-y-2" role="group" aria-label={t("placeholdersOf", { label })}>
        <p className="text-xs font-medium">{t("placeholders")}</p>
        <div className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.value}
              type="button"
              draggable
              title={t(chip.value === "{npc}" ? "chipNpc" : "chipPlayer")}
              className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border transition hover:text-foreground hover:ring-primary/40"
              onDragStart={(event) => {
                event.stopPropagation();
                event.dataTransfer.setData("text/plain", chip.value);
                event.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => insert(chip.value)}
            >
              {chip.value}
            </button>
          ))}
        </div>
      </div>
      {invalid ? (
        <p role="alert" className="text-destructive-text text-xs">
          {!value ? t("enterText") : t("textInvalid")}
        </p>
      ) : null}
      {value ? (
        <div className="rounded-xs bg-surface-raised p-3 text-sm" aria-label={t("previewOf", { label })}>
          {value.replace(/\{[^{}]+\}/g, (token) => "[" + (examples[token] ?? t("unknownValue")) + "]")}
        </div>
      ) : null}
      {command &&
      playerAvailability !== "required" &&
      /\{(?:player|player\.name|player_uuid|player\.uuid)\}/.test(value) ? (
        <p role="alert" className="text-status-warning text-xs">
          {t("commandUsesPlayer")}
        </p>
      ) : null}
      {playerAvailability !== "required" &&
      storyVariables.some((variable) => variable.scope === "player" && value.includes(`{variable:${variable.key}}`)) ? (
        <p role="alert" className="text-status-warning text-xs">
          {t("textUsesPlayerVariable")}
        </p>
      ) : null}
    </InspectorField>
  );
}
