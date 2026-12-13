"use client";

import { useMemo, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useServerItemRefs } from "@/api/item-references";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { MinecraftItemIcon } from "./minecraft-item-icon";
import { buildItemCatalogue, type Pickable } from "./item-catalogue";
export { buildItemCatalogue } from "./item-catalogue";
export type { Pickable } from "./item-catalogue";
import { cn } from "@/components/ui/utils";

/** How many rows the picker paints at once. The registry is 1505 long; a popover is not a table. */
const RENDER_CAP = 60;

/** The merged catalogue for one server, plus a by-key index for rendering what is already chosen. */
export function useItemCatalogue(serverId: string | undefined): {
  catalogue: Pickable[];
  byKey: Map<string, Pickable>;
} {
  const { data: refs } = useServerItemRefs(serverId);

  const catalogue = useMemo(() => buildItemCatalogue(refs), [refs]);

  const byKey = useMemo(() => new Map(catalogue.map((c) => [c.key, c])), [catalogue]);
  return { catalogue, byKey };
}

/**
 * The picker itself: a trigger you supply, and a popover that searches the catalogue.
 *
 * `fits` is a FILTER and never a rule — Minecraft will happily let a character wear a pumpkin on
 * its head, and the toggle turns the whole registry back on. Slots with no notion of "fitting"
 * (a hand, a bag) simply pass nothing.
 *
 * `amount` turns on the stack-size row. Absent for equipment, where a stack of three helmets is not
 * a thing a slot can hold.
 */
export function ItemPicker({
  title,
  catalogue,
  value,
  fits,
  amount,
  onAmount,
  onPick,
  children,
  showKey = false,
  emptyLabel,
}: {
  title: string;
  catalogue: Pickable[];
  /** What is stored right now, or null. */
  value: string | null;
  fits?: (bareKey: string) => boolean;
  amount?: number;
  onAmount?: (next: number) => void;
  onPick: (key: string | null) => void;
  /** The trigger. */
  children: ReactNode;
  /** Technical keys are hidden by default; callers can explicitly expose them for internal tools. */
  showKey?: boolean;
  /** Caller-facing language for clearing a populated slot. */
  emptyLabel?: string;
}) {
  const t = useTranslations("NpcItemPicker");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [onlyFitting, setOnlyFitting] = useState(!!fits);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalogue.filter((c) => {
      if (onlyFitting && fits) {
        const fittingKey = c.custom ? c.material ?? c.key : c.key;
        if (!fits(fittingKey.replace(/^minecraft:/, ""))) return false;
      }
      if (!q) return true;
      return c.label.toLowerCase().includes(q) || c.key.toLowerCase().includes(q);
    });
  }, [catalogue, query, onlyFitting, fits]);

  const shown = matches.slice(0, RENDER_CAP);
  const hidden = matches.length - shown.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>

      <PopoverContent
        align="center"
        aria-label={title}
        className="bg-popover text-popover-foreground w-72 rounded-[28px] border-0 p-2"
      >
        {fits ? (
          <div className="mb-2 flex justify-end">
            <label className="text-muted-foreground flex items-center gap-1.5 text-[10px]">
              {t("compatibleOnly")}
              <Switch
                aria-label={t("compatibleOnlyAria")}
                checked={onlyFitting}
                onCheckedChange={setOnlyFitting}
              />
            </label>
          </div>
        ) : null}

        {/* The stack size, only where a stack is a thing. Shown ABOVE the list and only once
            something is in the slot: a quantity for an empty slot is a number with no object. */}
        {amount !== undefined && onAmount && value ? (
          <div className="bg-surface-raised mb-2 flex items-center gap-2 rounded-[28px] border-0 p-2">
            <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">
              {t("quantity")}
            </span>
            <Input
              type="number"
              min={1}
              max={64}
              value={amount}
              aria-label={t("quantity")}
              className="h-7 w-16 rounded-[28px] border-0 text-xs"
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                onAmount(Number.isNaN(n) ? 1 : Math.max(1, Math.min(64, n)));
              }}
            />
            <button
              type="button"
              onClick={() => onAmount(64)}
              className="text-muted-foreground hover:text-foreground text-[10px] underline-offset-2 hover:underline"
            >
              {t("fullStack")}
            </button>
          </div>
        ) : null}

        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("search")}
          className="mb-2 h-8 rounded-[28px] border-0 text-xs"
        />

        <div className="max-h-64 space-y-1 overflow-y-auto">
          <button
            type="button"
            onClick={() => {
              onPick(null);
              setOpen(false);
            }}
            className="hover:bg-muted text-muted-foreground flex w-full items-center gap-2 rounded-[28px] border-0 px-3 py-1.5 text-left text-xs transition-colors duration-[var(--duration-quick)]"
          >
            <X className="size-3.5 shrink-0" aria-hidden />
            {emptyLabel ?? t("emptySlot")}
          </button>

          {shown.length === 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-xs">
              {onlyFitting ? t("noneCompatible") : t("none")}
            </p>
          ) : (
            ([
              ["theatron", t("theatronItems"), shown.filter((item) => item.custom)],
              ["minecraft", "Minecraft", shown.filter((item) => !item.custom)],
            ] as const).map(([group, heading, items]) => items.length ? (
              <section key={group} aria-label={heading} className="space-y-1">
                <p className="text-muted-foreground px-3 pb-0.5 pt-2 text-[9px] font-medium uppercase tracking-[0.14em]">
                  {heading}
                </p>
                {items.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      onPick(c.key);
                      setOpen(false);
                    }}
                    className={cn(
                      "hover:bg-muted flex w-full items-center gap-2 rounded-[28px] border-0 px-3 py-1.5 text-left transition-colors duration-[var(--duration-quick)]",
                      c.key === value && "bg-muted",
                    )}
                  >
                    <MinecraftItemIcon
                      itemKey={c.key}
                      textureHash={c.textureHash}
                      textureHashes={c.textureHashes}
                      modelHash={c.modelHash}
                      fallbackItemKey={c.material}
                      className="size-6 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs">{c.label}</span>
                      {showKey ? (
                        <span className="text-muted-foreground block truncate font-mono text-[10px]">
                          {c.key}
                        </span>
                      ) : null}
                    </span>
                    {c.custom ? (
                      <span className="bg-primary/15 text-primary shrink-0 rounded-[28px] border-0 px-2 py-0.5 text-[9px]">
                        {t("custom")}
                      </span>
                    ) : null}
                  </button>
                ))}
              </section>
            ) : null)
          )}

          {/* Saying what was cut, rather than letting a truncated list read as the whole catalogue. */}
          {hidden > 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-[10px]">
              {t("more", { count: hidden })}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
