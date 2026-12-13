import { useState } from "react";
import { useTranslations } from "next-intl";
import { InspectorSelect } from "@/features/studio-flow/components/flow/inspector-select";
import { COOLDOWN_UNIT_SECONDS, rewardCooldownParts, STUDIO_FLOW_LIMITS, type CooldownUnit } from "@/features/studio-flow/components/flow/studio-flow-contract";
import { numberConfig } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import { ScopedNumberField } from "@/features/studio-flow/components/flow/scoped/fields/number-fields";

export function RepeatabilityFields({
  config,
  onChange,
}: {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const t = useTranslations("FlowScoped");
  const rewardPolicy =
    config.rewardPolicy && typeof config.rewardPolicy === "object"
      ? (config.rewardPolicy as Record<string, unknown>)
      : { mode: "always" };
  const repeatability = String(rewardPolicy.mode ?? "always");
  const initialCooldown =
    repeatability === "cooldown-per-player"
      ? {
          value: numberConfig(rewardPolicy.duration, 1),
          unit: String(rewardPolicy.unit ?? "minutes") as CooldownUnit,
        }
      : rewardCooldownParts(60);
  const [cooldownValue, setCooldownValue] = useState(initialCooldown.value);
  const [cooldownUnit, setCooldownUnit] = useState<CooldownUnit>(
    initialCooldown.unit,
  );
  const persistCooldown = (value: number, unit: CooldownUnit) => {
    setCooldownValue(value);
    setCooldownUnit(unit);
    onChange({
      ...config,
      rewardPolicy: { mode: "cooldown-per-player", duration: value, unit },
    });
  };
  return (
    <div className="space-y-4 rounded-2xl bg-surface-raised p-3">
      <InspectorSelect
        label={t("fields.repeatability")}
        value={repeatability}
        options={[
          { value: "always", label: t("fields.repeatAlways") },
          {
            value: "once-per-publication",
            label: t("fields.repeatOncePerPublication"),
          },
          {
            value: "cooldown-per-player",
            label: t("fields.repeatCooldown"),
          },
        ]}
        onChange={(value) =>
          onChange({
            ...config,
            rewardPolicy:
              value === "cooldown-per-player"
                ? { mode: value, duration: cooldownValue, unit: cooldownUnit }
                : { mode: value },
          })
        }
      />
      {repeatability === "cooldown-per-player" ? (
        <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-2">
          <ScopedNumberField
            label={t("fields.duration")}
            min={1}
            max={Math.floor(
              STUDIO_FLOW_LIMITS.rewardCooldownSeconds /
                COOLDOWN_UNIT_SECONDS[cooldownUnit],
            )}
            value={cooldownValue}
            onChange={(value) => persistCooldown(value, cooldownUnit)}
          />
          <InspectorSelect
            label={t("fields.unit")}
            value={cooldownUnit}
            options={(["seconds", "minutes", "hours", "days"] as const).map((unit) => ({
              value: unit,
              label: t(`fields.units.${unit}`),
            }))}
            onChange={(unit) =>
              persistCooldown(cooldownValue, unit as CooldownUnit)
            }
          />
        </div>
      ) : null}
    </div>
  );
}
