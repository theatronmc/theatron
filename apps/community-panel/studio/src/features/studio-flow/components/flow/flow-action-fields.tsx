"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Textarea } from "@/components/ui/textarea";
import { InspectorField } from "./flow-inspector-controls";
import type { FlowPlayerAvailability } from "./flow-inspector-presentation";
import type { FlowEventValue } from "./flow-value-field";
import { createFlowActionBuilders, flowStoryValues, type FlowActionStoryResource } from "./flow-action-field-builders";
import { FlowMessageActionFields } from "./flow-action-text-fields";
import { FlowPlayerActionFields } from "./flow-action-player-fields";
import { FlowWorldActionFields } from "./flow-action-world-fields";
import { FlowNpcActionFields } from "./flow-action-npc-fields";

const BASIC_ACTION_TYPES = [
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
];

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
}: Readonly<{
  nodeType: string;
  config: Record<string, unknown>;
  eventReferences?: string[];
  eventValues?: FlowEventValue[];
  compositionId?: string;
  serverId?: string;
  contextKeys?: readonly string[];
  storyResources?: FlowActionStoryResource[];
  playerAvailability?: FlowPlayerAvailability;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const t = useTranslations("FlowInspectorActions");
  const storyValues = flowStoryValues(storyResources);
  const builders = createFlowActionBuilders({ config, onChange, eventValues, storyValues, playerAvailability });
  if (nodeType === "action.variable-set" || nodeType.startsWith("action.quest-reward-")) return null;
  const sectionProps = { nodeType, config, builders, onChange };
  return (
    <section className="space-y-4" aria-label={t("section")}>
      <FlowMessageActionFields
        nodeType={nodeType}
        config={config}
        builders={builders}
        eventValues={eventValues}
        eventReferences={eventReferences}
        contextKeys={contextKeys}
        storyValues={storyValues}
        playerAvailability={playerAvailability}
      />
      <FlowPlayerActionFields {...sectionProps} compositionId={compositionId} serverId={serverId} />
      <FlowWorldActionFields {...sectionProps} />
      <FlowNpcActionFields {...sectionProps} compositionId={compositionId} />
      {BASIC_ACTION_TYPES.includes(nodeType) ? null : <FlowAdvancedActionConfig config={config} onChange={onChange} />}
    </section>
  );
}

function FlowAdvancedActionConfig({
  config,
  onChange,
}: Readonly<{
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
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
