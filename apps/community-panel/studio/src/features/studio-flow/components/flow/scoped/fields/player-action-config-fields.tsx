import { useTranslations } from "next-intl";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { FlowItemSelect } from "@/features/studio-flow/components/flow/flow-inspector-controls";
import { InspectorSelect } from "@/features/studio-flow/components/flow/inspector-select";
import { experienceAmountMax, STUDIO_FLOW_LIMITS } from "@/features/studio-flow/components/flow/studio-flow-contract";
import { COMMON_MINECRAFT_SOUND_KEYS, MINECRAFT_EFFECT_KEYS, effectLabelIt, soundLabelIt } from "@/features/studio-flow/components/flow/flow-registry-labels";
import { type FlowDestinationOption, numberConfig } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import { RangeField, ScopedNumberField } from "@/features/studio-flow/components/flow/scoped/fields/number-fields";
import { RepeatabilityFields } from "@/features/studio-flow/components/flow/scoped/fields/repeatability-fields";
import { TeleportFields } from "@/features/studio-flow/components/flow/scoped/fields/teleport-fields";
import { RegistryField } from "@/features/studio-flow/components/flow/scoped/fields/registry-field";

export function PlayerActionConfigFields({
  serverId,
  actionType,
  config,
  destinations = [],
  onChange,
}: {
  serverId?: string;
  actionType: string;
  config: Record<string, unknown>;
  destinations?: FlowDestinationOption[];
  onChange: (config: Record<string, unknown>) => void;
}) {
  const t = useTranslations("FlowScoped");
  const nodeText = useFlowNodeText();
  if (actionType === "action.player-give-item") {
    return (
      <div className="space-y-4">
        <FlowItemSelect
          value={String(config.itemKey ?? "")}
          serverId={serverId}
          onChange={(itemKey) => onChange({ ...config, itemKey })}
        />
        <ScopedNumberField
          label={t("fields.amount")}
          min={1}
          max={64}
          value={numberConfig(config.amount, 1)}
          onChange={(amount) => onChange({ ...config, amount })}
        />
        <RepeatabilityFields config={config} onChange={onChange} />
      </div>
    );
  }
  if (actionType === "action.player-give-experience") {
    const mode = String(config.mode ?? "points");
    const amountMax = experienceAmountMax(mode);
    return (
      <div className="space-y-4">
        <InspectorSelect
          label={t("fields.experienceType")}
          value={mode}
          options={[
            { value: "points", label: t("fields.xpPoints") },
            { value: "levels", label: t("fields.xpLevels") },
          ]}
          onChange={(nextMode) =>
            onChange({
              ...config,
              mode: nextMode,
              amount: Math.min(
                numberConfig(config.amount, 1),
                experienceAmountMax(nextMode),
              ),
            })
          }
        />
        <div className="space-y-2">
          <ScopedNumberField
            label={t("fields.amount")}
            min={1}
            max={amountMax}
            value={Math.min(numberConfig(config.amount, 1), amountMax)}
            onChange={(amount) => onChange({ ...config, amount })}
          />
        </div>
        <RepeatabilityFields config={config} onChange={onChange} />
      </div>
    );
  }
  if (actionType === "action.player-teleport") {
    return (
      <TeleportFields
        config={config}
        destinations={destinations}
        onChange={onChange}
      />
    );
  }
  if (actionType === "action.player-effect") {
    return (
      <div className="space-y-4">
        <RegistryField
          label={t("fields.effect")}
          pickerTitle={t("fields.effectPickerTitle")}
          value={String(config.effectKey ?? "minecraft:speed")}
          options={MINECRAFT_EFFECT_KEYS.map((value) => ({
            value,
            label: effectLabelIt(value, nodeText.t),
          }))}
          placeholder={t("fields.effectSearch")}
          onChange={(effectKey) => onChange({ ...config, effectKey })}
        />
        <ScopedNumberField
          label={t("fields.durationSeconds")}
          min={1}
          max={STUDIO_FLOW_LIMITS.effectDurationSeconds}
          value={numberConfig(config.durationSeconds, 10)}
          onChange={(durationSeconds) =>
            onChange({ ...config, durationSeconds })
          }
        />
        <ScopedNumberField
          label={t("fields.amplifier")}
          min={0}
          max={STUDIO_FLOW_LIMITS.effectAmplifier}
          value={numberConfig(config.amplifier, 0)}
          onChange={(amplifier) => onChange({ ...config, amplifier })}
        />
        <InspectorSelect
          label={t("fields.particles")}
          value={config.particles === false ? "hidden" : "visible"}
          options={[
            { value: "visible", label: t("fields.particlesVisible") },
            { value: "hidden", label: t("fields.particlesHidden") },
          ]}
          onChange={(value) =>
            onChange({ ...config, particles: value === "visible" })
          }
        />
      </div>
    );
  }
  if (actionType === "action.player-sound") {
    return (
      <div className="space-y-4">
        <RegistryField
          label={t("fields.sound")}
          pickerTitle={t("fields.soundPickerTitle")}
          value={String(
            config.soundKey ?? "minecraft:entity.experience_orb.pickup",
          )}
          options={COMMON_MINECRAFT_SOUND_KEYS.map((value) => ({
            value,
            label: soundLabelIt(value),
          }))}
          placeholder={t("fields.soundSearch")}
          onChange={(soundKey) => onChange({ ...config, soundKey })}
        />
        <RangeField
          label={t("fields.volume")}
          value={numberConfig(config.volume, 1)}
          min={0}
          max={16}
          step={0.1}
          landmarks={t("fields.volumeLandmarks", { max: 16 })}
          onChange={(volume) => onChange({ ...config, volume })}
        />
        <RangeField
          label={t("fields.pitch")}
          value={numberConfig(config.pitch, 1)}
          min={0.5}
          max={2}
          step={0.1}
          landmarks={t("fields.pitchLandmarks", { max: 2 })}
          onChange={(pitch) => onChange({ ...config, pitch })}
        />
      </div>
    );
  }
  return (
    <p className="text-muted-foreground text-sm">
      {t("fields.noSettings")}
    </p>
  );
}
