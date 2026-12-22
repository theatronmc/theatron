import { useTranslations } from "next-intl";
import {
  type RegionPeriodicHealth,
  type RegionPeriodicHunger,
  type RegionPolicy,
  type RegionPolicyMessage,
} from "@apeyron-engineering/shared-types";
import {
  REGION_POLICY_EXTRA_HELP,
  type RegionPolicyExtraField,
} from "@/features/studio-world/components/world-map/region-policy-catalog";
import { ValueSelect } from "@/features/studio-world/components/world-map/region-policy/fields/value-select";
import { EntitySetField } from "@/features/studio-world/components/world-map/region-policy/fields/entity-set";
import { PeriodicField } from "@/features/studio-world/components/world-map/region-policy/fields/periodic";
import { MessageField } from "@/features/studio-world/components/world-map/region-policy/fields/message";

export function RegionPolicyExtraControl({
  field,
  policy,
  fullRow,
  parentLabel,
  onChange,
}: {
  field: RegionPolicyExtraField;
  policy: RegionPolicy;
  fullRow: boolean;
  parentLabel?: string;
  onChange: (policy: RegionPolicy) => void;
}) {
  const t = useTranslations("MapRegionPolicy");
  const label = t(`field.${field}`);
  const help = REGION_POLICY_EXTRA_HELP[field] ? t(`help.${field}` as never) : undefined;

  switch (field) {
    case "gameMode":
      return (
        <ValueSelect
          label={label}
          help={help}
          fullRow={fullRow}
          value={policy.gameMode}
          parentLabel={parentLabel}
          values={{
            inherit: t("mode.inherit"),
            survival: t("mode.survival"),
            adventure: t("mode.adventure"),
            creative: t("mode.creative"),
            spectator: t("mode.spectator"),
          }}
          onChange={(gameMode) =>
            onChange({
              ...policy,
              gameMode: gameMode as RegionPolicy["gameMode"],
            })
          }
        />
      );
    case "weather":
      return (
        <ValueSelect
          label={label}
          help={help}
          fullRow={fullRow}
          value={policy.weather}
          parentLabel={parentLabel}
          values={{
            inherit: t("mode.inherit"),
            clear: t("weather.clear"),
            rain: t("weather.rain"),
            thunder: t("weather.thunder"),
          }}
          onChange={(weather) =>
            onChange({
              ...policy,
              weather: weather as RegionPolicy["weather"],
            })
          }
        />
      );
    case "denySpawn":
      return (
        <EntitySetField
          label={label}
          help={help}
          fullRow={fullRow}
          value={policy.denySpawn}
          parentLabel={parentLabel}
          onChange={(denySpawn) => onChange({ ...policy, denySpawn })}
        />
      );
    case "periodicHealth":
      return (
        <PeriodicField
          id="health"
          label={label}
          help={help}
          fullRow={fullRow}
          health
          value={policy.periodicHealth}
          parentLabel={parentLabel}
          modes={{
            inherit: t("mode.inherit"),
            disabled: t("periodic.off"),
            heal: t("periodic.heal"),
            damage: t("periodic.damage"),
          }}
          warning={
            policy.invincibility === "allow" && policy.periodicHealth.mode === "damage"
              ? t("warning.invincibleDamage")
              : undefined
          }
          onChange={(periodicHealth) =>
            onChange({
              ...policy,
              periodicHealth: periodicHealth as RegionPeriodicHealth,
            })
          }
        />
      );
    case "periodicHunger":
      return (
        <PeriodicField
          id="hunger"
          label={label}
          help={help}
          fullRow={fullRow}
          health={false}
          value={policy.periodicHunger}
          parentLabel={parentLabel}
          modes={{
            inherit: t("mode.inherit"),
            disabled: t("periodic.off"),
            feed: t("periodic.feed"),
            drain: t("periodic.drain"),
          }}
          onChange={(periodicHunger) =>
            onChange({
              ...policy,
              periodicHunger: periodicHunger as RegionPeriodicHunger,
            })
          }
        />
      );
    default:
      return (
        <MessageField
          label={label}
          help={help}
          fullRow={fullRow}
          value={policy[field] as RegionPolicyMessage}
          parentLabel={parentLabel}
          onChange={(message) => onChange({ ...policy, [field]: message })}
        />
      );
  }
}
