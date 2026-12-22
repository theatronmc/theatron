import { useRef, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import {
  flowTextReferenceIssues,
  GLOBAL_FLOW_VALUE_CONTEXT_KEYS,
  storyTextIssues,
} from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { FlowSelect } from "./flow-select";
import { InspectorField } from "./flow-inspector-controls";
import type { FlowActionBuilders } from "./flow-action-field-builders";
import type { FlowPlayerAvailability } from "./flow-inspector-presentation";
import type { FlowEventValue, FlowStoryValue } from "./flow-value-field";

const MESSAGE_ACTION_TYPES = ["action.command", "action.message", "action.player-actionbar", "action.player-title"];
const MESSAGE_TEXT_KEYS: Partial<Record<string, string>> = {
  "action.command": "command",
  "action.player-title": "title",
};

export function FlowMessageActionFields({
  nodeType,
  config,
  builders,
  eventValues,
  eventReferences,
  contextKeys,
  storyValues,
  playerAvailability,
}: Readonly<{
  nodeType: string;
  config: Record<string, unknown>;
  builders: FlowActionBuilders;
  eventValues: FlowEventValue[];
  eventReferences: string[];
  contextKeys: readonly string[];
  storyValues: FlowStoryValue[];
  playerAvailability: FlowPlayerAvailability;
}>) {
  const t = useTranslations("FlowInspectorActions");
  const { set } = builders;
  if (!MESSAGE_ACTION_TYPES.includes(nodeType)) return null;
  const textKey = MESSAGE_TEXT_KEYS[nodeType] ?? "message";
  let textLabel = t("message");
  if (nodeType === "action.command") textLabel = t("command");
  else if (nodeType === "action.player-title") textLabel = t("title");
  else if (nodeType === "action.player-actionbar") textLabel = t("actionBarText");
  return (
    <>
      <FlowTextField
        label={textLabel}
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
  );
}

function flowTextChips(contextKeys: readonly string[] = []): Array<{ value: string }> {
  return [{ value: "{player}" }, ...(contextKeys.includes("npc") ? [{ value: "{npc}" }] : [])];
}

function flowTextContext(contextKeys: readonly string[] = [], eventKeys: readonly string[] = []): string[] {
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
}: Readonly<{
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
}>) {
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
