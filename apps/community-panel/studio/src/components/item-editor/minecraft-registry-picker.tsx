"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Cuboid, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/components/ui/utils";

export function MinecraftIcon({
  id,
  className,
}: {
  id: string;
  className?: string;
}) {
  const vanilla = id.replace(/^minecraft:/, "");
  const [failed, setFailed] = useState<string | null>(null);
  if (!id.startsWith("minecraft:") || failed === id)
    return (
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-xs bg-primary/15 text-[10px] font-bold text-primary",
          className,
        )}
      >
        {id.startsWith("theatron:") ? "T" : vanilla.slice(0, 2).toUpperCase()}
      </span>
    );
  return (
    <span
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-xs bg-muted",
        className,
      )}
    >
      <img
        src={`https://mc.nerothe.com/img/1.21.4/minecraft_${vanilla}.png`}
        loading="lazy"
        onError={() => setFailed(id)}
        alt=""
        className="size-6 object-contain [image-rendering:pixelated]"
      />
    </span>
  );
}

export function MinecraftRegistryPicker({
  value,
  onChange,
  minecraftOptions,
  customOptions = [],
  placeholder: placeholderProp,
  ariaLabel,
  allowEmpty = false,
  disabled = false,
  modal = false,
  getOptionLabel = defaultOptionLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  minecraftOptions: string[];
  customOptions?: string[];
  placeholder?: string;
  ariaLabel?: string;
  allowEmpty?: boolean;
  disabled?: boolean;
  modal?: boolean;
  getOptionLabel?: (value: string) => string;
}) {
  const t = useTranslations("MinecraftRegistryPicker");
  const placeholder = placeholderProp ?? t("placeholder");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const allMinecraft = useMemo(
    () =>
      Array.from(
        new Set([
          ...minecraftOptions,
          value.startsWith("minecraft:") ? value : "",
        ]),
      )
        .filter(Boolean)
        .sort(),
    [minecraftOptions, value],
  );
  const display = value ? getOptionLabel(value) : placeholder;
  // Match the existing NPC ItemPicker: search the full catalogue, mount at most 60 rows.
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return [...allMinecraft, ...customOptions]
      .filter((option) => {
        const searchable =
          `${getOptionLabel(option)} ${option} ${option.replace(/_/g, " ")}`.toLowerCase();
        return words.every((word) => searchable.includes(word));
      })
      .sort(
        (a, b) =>
          Number(b === value) - Number(a === value) || a.localeCompare(b),
      );
  }, [allMinecraft, customOptions, getOptionLabel, query, value]);
  const shown = matches.slice(0, 60);
  const shownMinecraft = shown.filter((option) =>
    allMinecraft.includes(option),
  );
  const shownCustom = shown.filter((option) => !allMinecraft.includes(option));
  return (
    <Popover
      modal={modal}
      open={disabled ? false : open}
      onOpenChange={(next) => {
        if (!disabled) {
          setOpen(next);
          if (next) setQuery("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={disabled ? false : open}
          aria-label={ariaLabel ?? placeholder}
          disabled={disabled}
          className="text-foreground bg-surface-raised hover:bg-surface-raised/80 focus-visible:ring-ring/50 h-11 w-full justify-between rounded-full border-0 px-4 font-normal shadow-none focus-visible:ring-[3px]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <MinecraftIcon id={value || "minecraft:paper"} />
            <span className="truncate">{display}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="glass w-[min(26rem,calc(100vw-2rem))] rounded-[28px] border-0 p-2 shadow-float backdrop-blur-xl"
      >
        <Command shouldFilter={false} className="rounded-md bg-transparent">
          <CommandInput
            placeholder={t("search")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList
            className="overscroll-contain"
            onWheel={(event) => event.stopPropagation()}
          >
            <CommandEmpty>{t("noItems")}</CommandEmpty>
            {allowEmpty &&
              (!query || t("empty").toLowerCase().includes(query.toLowerCase())) && (
                <CommandGroup heading={t("noIngredient")}>
                  <CommandItem
                    className="rounded-full"
                    value="empty"
                    onSelect={() => {
                      onChange("");
                      setOpen(false);
                    }}
                  >
                    <span className="grid size-7 place-items-center rounded-xs border border-dashed text-xs text-muted-foreground">
                      —
                    </span>
                    <span>{t("empty")}</span>
                  </CommandItem>
                </CommandGroup>
              )}
            <CommandGroup heading={t("minecraft")}>
              {shownMinecraft.map((option) => (
                <RegistryItem
                  key={option}
                  value={option}
                  label={getOptionLabel(option)}
                  selected={value === option}
                  onSelect={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                />
              ))}
            </CommandGroup>
            {shownCustom.length > 0 && (
              <CommandGroup heading={t("theatronItems")}>
                {shownCustom.map((option) => (
                  <RegistryItem
                    key={option}
                    value={option}
                    label={getOptionLabel(option)}
                    selected={value === option}
                    onSelect={() => {
                      onChange(option);
                      setOpen(false);
                    }}
                  />
                ))}
              </CommandGroup>
            )}
            {matches.length > shown.length && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {t("more", { count: matches.length - shown.length })}
              </p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function RegistryItem({
  value,
  label,
  selected,
  onSelect,
}: {
  value: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const searchableKey = value.replace(/^minecraft:/, "").replace(/_/g, " ");
  return (
    <CommandItem
      className="rounded-full px-3 py-2"
      value={`${label} ${value} ${searchableKey}`}
      onSelect={onSelect}
    >
      <MinecraftIcon id={value} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {selected && <Check className="size-4 text-primary" />}
      {value.startsWith("theatron:") && (
        <Sparkles className="size-3.5 text-primary" />
      )}
      {!value.includes(":") && (
        <Cuboid className="size-3.5 text-muted-foreground" />
      )}
    </CommandItem>
  );
}

function defaultOptionLabel(value: string): string {
  return value.replace(/^minecraft:/, "");
}
