import { useTranslations } from "next-intl";
import { FlowSelect } from "./flow-select";
import { InspectorField } from "./flow-inspector-controls";
import { useFlowNodeText } from "./flow-node-text";
import { FLOW_DIRECTION_PRESETS, flowDirectionPreset } from "./flow-direction-presets";
import type { FlowActionSectionProps } from "./flow-action-field-builders";

const FLOW_PARTICLES = [
  { value: "FLAME", key: "flame" },
  { value: "SMOKE", key: "smoke" },
  { value: "HEART", key: "heart" },
  { value: "CLOUD", key: "cloud" },
  { value: "PORTAL", key: "portal" },
  { value: "CRIT", key: "crit" },
  { value: "END_ROD", key: "endRod" },
  { value: "ELECTRIC_SPARK", key: "electricSpark" },
] as const;
const FLOW_PROJECTILES = [
  { value: "arrow", key: "arrow" },
  { value: "egg", key: "egg" },
  { value: "ender_pearl", key: "enderPearl" },
  { value: "snowball", key: "snowball" },
] as const;

export function FlowWorldActionFields({ nodeType, config, builders, onChange }: FlowActionSectionProps) {
  const t = useTranslations("FlowInspectorActions");
  const { t: nodesT } = useFlowNodeText();
  const { number, registry } = builders;
  const directionOptions = FLOW_DIRECTION_PRESETS.map((preset) => ({
    value: preset.value,
    label: nodesT(`directions.${preset.value}`),
  }));
  return (
    <>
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
    </>
  );
}
