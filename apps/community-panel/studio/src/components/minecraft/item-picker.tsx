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
export type { Pickable } from "./item-catalogue";
import { cn } from "@/components/ui/utils";

const RENDER_CAP = 60;

export function useItemCatalogue(serverId: string | undefined): {
  catalogue: Pickable[];
  byKey: Map<string, Pickable>;
} {
  const { data: refs } = useServerItemRefs(serverId);

  const catalogue = useMemo(() => buildItemCatalogue(refs), [refs]);

  const byKey = useMemo(() => new Map(catalogue.map((c) => [c.key, c])), [catalogue]);
  return { catalogue, byKey };
}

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
}: Readonly<{
  title: string;
  catalogue: Pickable[];
  value: string | null;
  fits?: (bareKey: string) => boolean;
  amount?: number;
  onAmount?: (next: number) => void;
  onPick: (key: string | null) => void;
  children: ReactNode;
  showKey?: boolean;
  emptyLabel?: string;
}>) {
  const t = useTranslations("NpcItemPicker");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [onlyFitting, setOnlyFitting] = useState(!!fits);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalogue.filter((c) => {
      if (onlyFitting && fits) {
        const fittingKey = c.custom ? (c.material ?? c.key) : c.key;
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
              <Switch aria-label={t("compatibleOnlyAria")} checked={onlyFitting} onCheckedChange={setOnlyFitting} />
            </label>
          </div>
        ) : null}

        {amount !== undefined && onAmount && value ? (
          <div className="bg-surface-raised mb-2 flex items-center gap-2 rounded-[28px] border-0 p-2">
            <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{t("quantity")}</span>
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
            <p className="text-muted-foreground px-2 py-1.5 text-xs">{onlyFitting ? t("noneCompatible") : t("none")}</p>
          ) : (
            (
              [
                ["theatron", t("theatronItems"), shown.filter((item) => item.custom)],
                ["minecraft", "Minecraft", shown.filter((item) => !item.custom)],
              ] as const
            ).map(([group, heading, items]) =>
              items.length ? (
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
                          <span className="text-muted-foreground block truncate font-mono text-[10px]">{c.key}</span>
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
              ) : null,
            )
          )}

          {hidden > 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-[10px]">{t("more", { count: hidden })}</p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
