"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronsUpDown } from "lucide-react";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { COMBOBOX_POPOVER_PROPS, COMBOBOX_TRIGGER_CLASS } from "@/components/ui/combobox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/components/ui/utils";

const EMPTY_VALUE = "__flow-empty-selection__";

export interface FlowSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function FlowSelect({
  ariaLabel,
  value,
  options,
  placeholder,
  disabled = false,
  className,
  onValueChange,
}: Readonly<{
  ariaLabel: string;
  value: string;
  options: readonly FlowSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  onValueChange: (value: string) => void;
}>) {
  const t = useTranslations("FlowControls");
  const [open, setOpen] = useState(false);
  const listId = useId();
  const hasEmptyChoice = placeholder !== undefined;
  const selected = value ? options.find((option) => option.value === value) : undefined;
  return (
    <Popover {...COMBOBOX_POPOVER_PROPS} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          data-placeholder={!value ? "" : undefined}
          disabled={disabled}
          className={cn(COMBOBOX_TRIGGER_CLASS, className)}
        >
          <span className="min-w-0 flex-1 truncate text-left">{selected?.label ?? placeholder ?? t("select")}</span>
          <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        id={listId}
        align="start"
        className="glass z-[120] w-[var(--radix-popover-trigger-width)] rounded-[28px] border-0 p-2 shadow-float"
      >
        <Command className="rounded-md bg-transparent">
          <CommandList>
            <CommandGroup>
              {hasEmptyChoice ? (
                <FlowSelectItem
                  value={EMPTY_VALUE}
                  label={placeholder}
                  selected={!value}
                  onSelect={() => {
                    onValueChange("");
                    setOpen(false);
                  }}
                />
              ) : null}
              {options.map((option) => (
                <FlowSelectItem
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  selected={option.value === value}
                  disabled={option.disabled}
                  onSelect={() => {
                    onValueChange(option.value);
                    setOpen(false);
                  }}
                />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function FlowSelectItem({
  value,
  label,
  selected,
  disabled,
  onSelect,
}: Readonly<{
  value: string;
  label: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}>) {
  return (
    <CommandItem
      value={`${label} ${value}`}
      disabled={disabled}
      aria-selected={selected}
      onSelect={onSelect}
      className="rounded-sm data-[selected=true]:text-foreground"
    >
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <Check className={cn("size-4 shrink-0", selected ? "opacity-100" : "opacity-0")} />
    </CommandItem>
  );
}
