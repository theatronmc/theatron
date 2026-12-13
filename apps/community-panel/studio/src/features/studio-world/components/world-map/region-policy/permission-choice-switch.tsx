import { useId } from "react";
import { cn } from "@/components/ui/utils";

export function PermissionChoiceSwitch({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const name = useId();
  const labelId = `${name}-label`;

  return (
    <div className="grid min-w-0 gap-1.5">
      <span
        id={labelId}
        className="text-muted-foreground text-[10px] font-medium tracking-[0.12em] uppercase"
      >
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        aria-labelledby={labelId}
        className="bg-background/45 flex min-w-0 flex-wrap items-center gap-1 rounded-2xl p-1"
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                "relative min-w-0 cursor-pointer rounded-xs px-3 py-2 text-xs font-medium transition-[color,background-color,transform] duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] active:scale-[0.98] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60",
                selected
                  ? "bg-surface-raised text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                aria-label={option.label}
                checked={selected}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              <span className="block max-w-40 truncate">{option.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
