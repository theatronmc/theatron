import { useId } from "react";
import { type LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/utils";

type PolicyIconSwitchOption<T extends string> = {
  value: T;
  label: string;
  icon: LucideIcon;
  active: string;
  idle: string;
};

export function PolicyIconSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: T;
  options: readonly PolicyIconSwitchOption<T>[];
  onChange: (value: T) => void;
}>) {
  const name = useId();

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="bg-background/45 flex w-fit items-center gap-0.5 justify-self-start rounded-full p-1 md:justify-self-end"
    >
      {options.map((option) => {
        const Icon = option.icon;
        const selected = value === option.value;
        return (
          <label
            key={option.value}
            title={option.label}
            className={cn(
              "relative grid size-9 cursor-pointer place-items-center rounded-full transition-[color,background-color,transform] duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] active:scale-95 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60 has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-background",
              selected ? option.active : option.idle,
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
            <Icon className="size-4" aria-hidden />
          </label>
        );
      })}
    </div>
  );
}
