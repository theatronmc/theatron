import { useTranslations } from "next-intl";
import { Zap } from "lucide-react";
import { RangeSlider } from "@/components/ui/range-slider";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function Numeric({
  label,
  value,
  min,
  max,
  step = 1,
  slider = false,
  sliderStep = step,
  sliderMin = min,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  slider?: boolean;
  sliderStep?: number;
  sliderMin?: number;
  onChange: (value: number) => void;
}) {
  const t = useTranslations("ItemMechanics");
  return (
    <label className="grid gap-2 text-xs font-medium">
      <span>{label}</span>
      <span className="flex items-center gap-3">
        {slider && (
          <RangeSlider
            aria-label={label}
            min={sliderMin}
            max={max}
            step={sliderStep}
            value={Number.isFinite(value) ? value : sliderMin}
            onChange={(event) => onChange(Number(event.target.value))}
            className="flex-1"
          />
        )}
        <Input
          type="number"
          aria-invalid={
            !Number.isFinite(value) ||
            value < min ||
            value > max ||
            Math.abs(value / step - Math.round(value / step)) > 1e-9
          }
          aria-label={t("ui.valueOf", { label })}
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(event) =>
            onChange(
              event.target.value === "" ? NaN : Number(event.target.value),
            )
          }
          className={cn(
            "h-10 rounded-[28px] border-0 bg-surface-raised",
            slider && "w-24",
          )}
        />
      </span>
    </label>
  );
}

export function SectionHeading({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: typeof Zap;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
      <div>
        <h4 className="text-sm font-semibold">{title}</h4>
        <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  );
}
