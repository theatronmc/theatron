"use client";

import * as React from "react";

import { SegmentCount, segmentedItemClass, segmentedTrackClass } from "./tabs";
import { cn } from "./utils";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: React.ReactNode;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
}

function nextEnabled(enabled: number[], at: number, step: 1 | -1 | "first" | "last") {
  if (step === "first") return enabled[0];
  if (step === "last") return enabled[enabled.length - 1];
  return enabled[(at + step + enabled.length) % enabled.length];
}

export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  size = "default",
  variant = "default",
  className,
  itemClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  onItemPointerEnter,
}: Readonly<{
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  size?: "default" | "sm";
  variant?: "default" | "glass";
  className?: string;
  itemClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  onItemPointerEnter?: () => void;
}>) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const glass = variant === "glass";
  const enabled = options.flatMap((option, index) => (option.disabled ? [] : [index]));
  const selected = options.findIndex((option) => option.value === value);
  const tabStop = selected >= 0 && !options[selected]?.disabled ? selected : enabled[0];

  const move = (from: number, step: 1 | -1 | "first" | "last") => {
    if (enabled.length === 0) return;
    const at = enabled.indexOf(from);
    const target = nextEnabled(enabled, at, step) ?? -1;
    const option = options[target];
    if (!option) return;
    refs.current[target]?.focus();
    onValueChange(option.value);
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      data-slot="segmented-control"
      className={cn(
        glass ? "glass flex flex-wrap items-center gap-0.5 rounded-full p-1" : segmentedTrackClass(size),
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option["aria-label"]}
            title={option.title}
            disabled={option.disabled}
            tabIndex={index === tabStop ? 0 : -1}
            data-slot="segmented-item"
            data-state={active ? "active" : "inactive"}
            onPointerEnter={onItemPointerEnter}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => {
              const key = event.key;
              if (key === "ArrowRight" || key === "ArrowDown") move(index, 1);
              else if (key === "ArrowLeft" || key === "ArrowUp") move(index, -1);
              else if (key === "Home") move(index, "first");
              else if (key === "End") move(index, "last");
              else return;
              event.preventDefault();
            }}
            className={cn(
              glass
                ? [
                    "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium disabled:opacity-50",
                    "[&_svg]:size-4 [&_svg]:shrink-0",
                    active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  ]
                : segmentedItemClass(size),
              itemClassName,
            )}
          >
            {option.icon}
            {option.label}
            {option.count !== null && option.count !== undefined && <SegmentCount>{option.count}</SegmentCount>}
          </button>
        );
      })}
    </div>
  );
}
