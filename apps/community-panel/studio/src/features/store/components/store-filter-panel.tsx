"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  Check,
  ChevronDown,
  Clock,
  Coins,
  Euro,
  Infinity as InfinityIcon,
  Library,
  Tag,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import {
  PRICE_CURRENCIES,
  SHELF_AVAILABILITIES,
  type PriceCurrency,
  type ProductKind,
  type ShelfAvailability,
} from "@apeyron-engineering/store-contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";
import { useStoreLabels } from "@/hooks/use-store-labels";
import { KIND_ICONS } from "@/components/store/kind-glyph";

/** The criteria the panel shows and writes. Prices are euros as typed; the shelf asks in cents. */
export interface ShelfFilters {
  kinds: ProductKind[];
  minPrice: string;
  maxPrice: string;
  currencies: PriceCurrency[];
  availability: ShelfAvailability | null;
  hideOwned: boolean;
}

export const EMPTY_FILTERS: ShelfFilters = {
  kinds: [],
  minPrice: "",
  maxPrice: "",
  currencies: [],
  availability: null,
  hideOwned: false,
};

/** How many criteria are set: what the filter switch counts. */
export function countFilters(filters: ShelfFilters): number {
  return (
    filters.kinds.length +
    (filters.minPrice || filters.maxPrice ? 1 : 0) +
    filters.currencies.length +
    (filters.availability ? 1 : 0) +
    (filters.hideOwned ? 1 : 0)
  );
}

const CURRENCY_ICONS: Record<PriceCurrency, LucideIcon> = { EUR: Euro, COIN: Coins };
const AVAILABILITY_ICONS: Record<ShelfAvailability, LucideIcon> = { limited: Clock, permanent: InfinityIcon };

function withEntry<T>(list: T[], value: T): T[] {
  return [...list, value];
}

function withoutEntry<T>(list: T[], value: T): T[] {
  return list.filter((entry) => entry !== value);
}

/** The shelf's filter column. Each criterion folds (`<details>`); the two a buyer reaches for start open. */
export function StoreFilterPanel({
  kinds,
  filters,
  onChange,
}: Readonly<{
  /** The kinds on sale now: a criterion nothing matches is never offered. */
  kinds: readonly ProductKind[];
  filters: ShelfFilters;
  onChange: (next: Partial<ShelfFilters>) => void;
}>) {
  const t = useTranslations("Store.filters");
  const labels = useStoreLabels();
  return (
    <aside aria-label={t("title")} className="glass flex flex-col rounded-lg p-4">
      <div className="flex h-9 items-center justify-between gap-2 px-1">
        <p className="text-label">{t("title")}</p>
        {countFilters(filters) ? (
          <Button variant="ghost" size="sm" onClick={() => onChange(EMPTY_FILTERS)}>
            {t("reset")}
          </Button>
        ) : null}
      </div>

      {kinds.length ? (
        <FilterSection title={t("type")} icon={Tag} defaultOpen>
          {kinds.map((kind) => (
            <OptionRow
              key={kind}
              label={labels.kindFilter(kind)}
              icon={KIND_ICONS[kind]}
              checked={filters.kinds.includes(kind)}
              onChange={(on) =>
                onChange({ kinds: on ? withEntry(filters.kinds, kind) : withoutEntry(filters.kinds, kind) })
              }
            />
          ))}
        </FilterSection>
      ) : null}

      <FilterSection title={t("price")} icon={Euro} defaultOpen>
        <div className="flex items-center gap-2">
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            aria-label={t("minPrice")}
            placeholder={t("min")}
            value={filters.minPrice}
            onChange={(event) => onChange({ minPrice: event.target.value })}
          />
          <span aria-hidden className="text-muted-foreground">
            –
          </span>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            aria-label={t("maxPrice")}
            placeholder={t("max")}
            value={filters.maxPrice}
            onChange={(event) => onChange({ maxPrice: event.target.value })}
          />
        </div>
      </FilterSection>

      <FilterSection title={t("currency")} icon={Wallet}>
        {PRICE_CURRENCIES.map((currency) => (
          <OptionRow
            key={currency}
            label={labels.currency(currency)}
            icon={CURRENCY_ICONS[currency]}
            checked={filters.currencies.includes(currency)}
            onChange={(on) =>
              onChange({
                currencies: on ? withEntry(filters.currencies, currency) : withoutEntry(filters.currencies, currency),
              })
            }
          />
        ))}
      </FilterSection>

      <FilterSection title={t("availability")} icon={Clock}>
        {SHELF_AVAILABILITIES.map((value) => (
          <OptionRow
            key={value}
            label={t(`availabilities.${value}`)}
            icon={AVAILABILITY_ICONS[value]}
            checked={filters.availability === value}
            // One, the other or neither: ticking the one that is on clears it.
            onChange={(on) => onChange({ availability: on ? value : null })}
          />
        ))}
      </FilterSection>

      <FilterSection title={t("library")} icon={Library}>
        <OptionRow
          label={t("hideOwned")}
          icon={Library}
          checked={filters.hideOwned}
          onChange={(on) => onChange({ hideOwned: on })}
        />
      </FilterSection>
    </aside>
  );
}

/** One option: the whole row lights up; the checkbox stays in the markup for its role and keyboard. */
function OptionRow({
  label,
  icon: Icon,
  checked,
  onChange,
}: Readonly<{
  label: string;
  icon: LucideIcon;
  checked: boolean;
  onChange: (checked: boolean) => void;
}>) {
  return (
    <label
      className={cn(
        "group/row text-body flex min-h-control-md cursor-pointer items-center gap-3 rounded-md px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        checked ? "bg-primary/20 text-primary font-medium" : "bg-surface-raised/50 hover:bg-surface-raised",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-sm transition-colors",
          checked ? "bg-primary/25" : "bg-surface-raised text-muted-foreground group-hover/row:text-foreground",
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Check aria-hidden className={cn("size-4 shrink-0 transition-opacity", checked ? "opacity-100" : "opacity-0")} />
    </label>
  );
}

function FilterSection({
  title,
  icon: Icon,
  defaultOpen,
  children,
}: Readonly<{
  title: string;
  icon: LucideIcon;
  defaultOpen?: boolean;
  children: ReactNode;
}>) {
  return (
    <details open={defaultOpen} className="group border-border/40 border-t py-4 first-of-type:border-t-0">
      <summary className="text-label flex min-h-9 cursor-pointer list-none items-center gap-2.5 px-1 [&::-webkit-details-marker]:hidden">
        <span className="bg-primary/15 text-primary grid size-7 shrink-0 place-items-center rounded-sm">
          <Icon aria-hidden className="size-4" />
        </span>
        <span className="flex-1">{title}</span>
        <ChevronDown aria-hidden className="text-muted-foreground size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-1.5 pt-3">{children}</div>
    </details>
  );
}
