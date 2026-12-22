"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/components/ui/utils";
import { npcEntityTypeLabel, type NpcEntityTypeOption } from "./npc-entity-types";

export function NpcEntityTypePicker({
  value,
  items,
  onChange,
}: Readonly<{
  value: string;
  items: NpcEntityTypeOption[];
  onChange: (value: string) => void;
}>) {
  const t = useTranslations("NpcProfile");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = items.find((item) => item.value === value);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.value.toLowerCase().includes(q) ||
        item.aliases.some((alias) => alias.toLowerCase().includes(q)),
    );
  }, [items, query]);
  const groups = useMemo(() => {
    const grouped = new Map<string, NpcEntityTypeOption[]>();
    for (const item of matches) grouped.set(item.category, [...(grouped.get(item.category) ?? []), item]);
    return [...grouped.entries()];
  }, [matches]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("typeLabel")}
          className="bg-surface-raised flex h-11 w-full items-center justify-between gap-2 rounded-full px-4 text-sm transition-[color,box-shadow] outline-none focus-visible:ring-ring/50 focus-visible:ring-[3px]"
        >
          <span className="truncate">{selected?.label ?? npcEntityTypeLabel(value, items, t("unsupportedType"))}</span>
          <ChevronDown className="text-muted-foreground size-4 shrink-0" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t("typeListLabel")}
        className="bg-popover text-popover-foreground w-[var(--radix-popover-trigger-width)] rounded-[28px] p-2"
      >
        <div className="relative mb-2">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchTypes")}
            className="h-8 pl-9 text-xs"
          />
        </div>
        <div className="max-h-64 space-y-1 overflow-y-auto">
          {matches.length === 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-xs">{t("noTypeFound")}</p>
          ) : (
            groups.map(([category, categoryItems]) => (
              <div key={category} className="not-last:mb-2">
                <p className="text-muted-foreground px-3 py-1 text-[11px] font-medium uppercase">{category}</p>
                {categoryItems.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      onChange(item.value);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "hover:bg-muted flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs transition-colors duration-[var(--duration-quick)]",
                      item.value === value && "bg-muted",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.value === value ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
