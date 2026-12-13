import { Input } from "@/components/ui/input";
import { RangeSlider } from "@/components/ui/range-slider";

export function ScopedNumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block space-y-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) =>
          onChange(
            Math.max(min, Math.min(max, Number(event.target.value) || min)),
          )
        }
      />
    </label>
  );
}

export function RangeField({
  label,
  value,
  min,
  max,
  step,
  landmarks,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  landmarks: string;
  onChange: (value: number) => void;
}) {
  const bounded = Math.max(min, Math.min(max, value));
  return (
    <div className="space-y-2 rounded-2xl bg-surface-raised p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <span className="rounded-full bg-background px-2.5 py-1 text-xs font-semibold tabular-nums">
          {bounded}
        </span>
      </div>
      <RangeSlider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={bounded}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <p className="text-muted-foreground text-[11px]">
        {landmarks}
      </p>
    </div>
  );
}
