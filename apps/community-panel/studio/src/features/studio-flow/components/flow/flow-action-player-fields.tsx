import { useTranslations } from "next-intl";
import { VANILLA_FLOW_SOUND_KEYS_SET } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { FlowSelect } from "./flow-select";
import { FlowItemSelect, FlowRepeatability, InspectorField } from "./flow-inspector-controls";
import { MINECRAFT_EFFECT_KEYS, effectLabelIt, soundLabelIt } from "./flow-registry-labels";
import { useFlowNodeText } from "./flow-node-text";
import { FlowDestinationSelect } from "./flow-destination-select";
import type { FlowActionSectionProps } from "./flow-action-field-builders";

export function FlowPlayerActionFields({
  nodeType,
  config,
  builders,
  onChange,
  compositionId,
  serverId,
}: FlowActionSectionProps & { compositionId?: string; serverId?: string }) {
  const t = useTranslations("FlowInspectorActions");
  const { t: nodesT } = useFlowNodeText();
  const { set, field, number, registry } = builders;
  return (
    <>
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
    </>
  );
}
