import { useTranslations } from "next-intl";
import { NPC_ACTION_OPERATIONS } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import { NpcGestureFields } from "./npc-gesture-fields";
import { npcOperationLabel } from "./flow-editor-presentation";
import { FlowSelect } from "./flow-select";
import { FlowNumberField, InspectorField } from "./flow-inspector-controls";
import { useFlowNodeText } from "./flow-node-text";
import { FlowDestinationSelect } from "./flow-destination-select";
import type { FlowActionSectionProps } from "./flow-action-field-builders";

export function FlowNpcActionFields({
  nodeType,
  config,
  builders,
  onChange,
  compositionId,
}: FlowActionSectionProps & { compositionId?: string }) {
  const t = useTranslations("FlowInspectorActions");
  const { t: nodesT } = useFlowNodeText();
  const { set } = builders;
  const npcOperations = (NPC_ACTION_OPERATIONS as Record<string, readonly string[]>)[nodeType];
  const npcOperation = String(config.operation ?? npcOperations?.[0] ?? "");
  return (
    <>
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
    </>
  );
}
