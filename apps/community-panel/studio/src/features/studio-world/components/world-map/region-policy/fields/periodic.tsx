import { useTranslations } from "next-intl";
import { type RegionPeriodicHealth, type RegionPeriodicHunger } from "@apeyron-engineering/shared-types";
import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ValueSelect } from "@/features/studio-world/components/world-map/region-policy/fields/value-select";
import { RegionPolicySubAccordion } from "@/features/studio-world/components/world-map/region-policy/sub-accordion";

function defaultThreshold(mode: string): number {
  if (mode === "heal") return 10;
  return mode === "feed" ? 20 : 0;
}

export function PeriodicField({
  id,
  label,
  help,
  fullRow = false,
  health,
  value,
  modes,
  parentLabel,
  warning,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  help?: string;
  fullRow?: boolean;
  health: boolean;
  value: RegionPeriodicHealth | RegionPeriodicHunger;
  modes: Record<string, string>;
  parentLabel?: string;
  warning?: string;
  onChange: (value: RegionPeriodicHealth | RegionPeriodicHunger) => void;
}>) {
  const t = useTranslations("MapRegionPolicy");
  const active = !["inherit", "disabled"].includes(value.mode);
  const patch = (field: "amount" | "intervalSeconds" | "threshold", raw: string) =>
    onChange({ ...value, [field]: Number(raw) });
  return (
    <div className="min-w-0 space-y-2">
      <ValueSelect
        label={label}
        help={help}
        fullRow={fullRow}
        value={value.mode}
        values={modes}
        parentLabel={parentLabel}
        onChange={(mode) =>
          onChange(
            mode === "inherit" || mode === "disabled"
              ? { mode }
              : ({
                  mode,
                  amount: 1,
                  intervalSeconds: 5,
                  threshold: defaultThreshold(mode),
                } as RegionPeriodicHealth | RegionPeriodicHunger),
          )
        }
      />
      {warning ? (
        <p className="text-warning flex items-center gap-1 text-xs">
          <AlertTriangle className="size-3" aria-hidden />
          {warning}
        </p>
      ) : null}
      {active ? (
        <RegionPolicySubAccordion id={`periodic-${id}`} title={t("advanced.title")}>
          <div className="grid gap-3 sm:grid-cols-3">
            <AdvancedNumberField
              label={t("advanced.amount")}
              min={health ? 0.5 : 1}
              step={health ? 0.5 : 1}
              value={"amount" in value ? value.amount : 1}
              onChange={(raw) => patch("amount", raw)}
            />
            <AdvancedNumberField
              label={t("advanced.interval")}
              min={1}
              step={1}
              value={"intervalSeconds" in value ? value.intervalSeconds : 5}
              onChange={(raw) => patch("intervalSeconds", raw)}
            />
            <AdvancedNumberField
              label={t("advanced.threshold")}
              min={0}
              max={health ? 10 : 20}
              step={health ? 0.5 : 1}
              value={"threshold" in value ? value.threshold : 0}
              onChange={(raw) => patch("threshold", raw)}
            />
          </div>
        </RegionPolicySubAccordion>
      ) : null}
    </div>
  );
}

export function AdvancedNumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: Readonly<{
  label: string;
  value: number;
  min: number;
  max?: number;
  step: number;
  onChange: (value: string) => void;
}>) {
  return (
    <label className="min-w-0 space-y-1.5">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
