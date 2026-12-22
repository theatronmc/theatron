"use client";

import { useTranslations } from "next-intl";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { STORE_SORTS, type StoreSort } from "@apeyron-engineering/store-contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStoreLabels } from "@/hooks/use-store-labels";
import type { ShelfFilters } from "./store-filter-panel";

/** Search, order, and the button that opens the filter panel. */
export function ShelfControls({
  panelOpen,
  active,
  sort,
  text,
  onTogglePanel,
  onSortChange,
  onTextChange,
}: Readonly<{
  panelOpen: boolean;
  active: number;
  sort: StoreSort;
  text: string;
  onTogglePanel: () => void;
  onSortChange: (sort: StoreSort) => void;
  onTextChange: (text: string) => void;
}>) {
  const t = useTranslations("Store");
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="flex items-center gap-3 lg:contents">
        <Button
          type="button"
          size="icon"
          variant={panelOpen || active ? "default" : "secondary"}
          aria-label={panelOpen ? t("hideFilters") : t("showFilters")}
          aria-expanded={panelOpen}
          className="shrink-0 lg:order-1"
          onClick={onTogglePanel}
        >
          <SlidersHorizontal aria-hidden />
          {active ? (
            <span className="bg-primary text-primary-foreground ring-background absolute -top-1 -right-1 grid size-5 place-items-center rounded-full text-[0.65rem] font-semibold ring-2">
              {active}
            </span>
          ) : null}
        </Button>
        <Select value={sort} onValueChange={(value) => onSortChange(value as StoreSort)}>
          <SelectTrigger aria-label={t("sortLabel")} className="min-w-0 flex-1 lg:order-3 lg:w-56 lg:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STORE_SORTS.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`sorts.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="relative w-full min-w-0 lg:order-2 lg:flex-1">
        <Search
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2"
        />
        <Input
          type="search"
          aria-label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          className="pl-10"
        />
      </div>
    </div>
  );
}

/** One criterion the shelf is filtered by, and the way out of it. */
function FilterChip({ label, onRemove }: Readonly<{ label: string; onRemove: () => void }>) {
  const t = useTranslations("Store");
  return (
    <span className="bg-primary/15 text-primary text-caption inline-flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("removeFilter", { label })}
        className="hover:bg-primary/20 grid size-5 place-items-center rounded-full transition-colors outline-none"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

/** The chips of the filters in force, each removable, and the control that clears them all. */
export function ActiveFilters({
  filters,
  onChange,
  onClearAll,
}: Readonly<{
  filters: ShelfFilters;
  onChange: (next: Partial<ShelfFilters>) => void;
  onClearAll: () => void;
}>) {
  const t = useTranslations("Store");
  const labels = useStoreLabels();
  const { minPrice: min, maxPrice: max } = filters;
  let priceRange = t("priceUpTo", { max });
  if (min && max) priceRange = t("priceBetween", { min, max });
  else if (min) priceRange = t("priceFrom", { min });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {filters.kinds.map((kind) => (
        <FilterChip
          key={kind}
          label={labels.kindFilter(kind)}
          onRemove={() => onChange({ kinds: filters.kinds.filter((value) => value !== kind) })}
        />
      ))}
      {filters.minPrice || filters.maxPrice ? (
        <FilterChip label={priceRange} onRemove={() => onChange({ minPrice: "", maxPrice: "" })} />
      ) : null}
      {filters.currencies.map((currency) => (
        <FilterChip
          key={currency}
          label={labels.currency(currency)}
          onRemove={() => onChange({ currencies: filters.currencies.filter((value) => value !== currency) })}
        />
      ))}
      {filters.availability ? (
        <FilterChip
          label={t(`filters.availabilities.${filters.availability}`)}
          onRemove={() => onChange({ availability: null })}
        />
      ) : null}
      {filters.hideOwned ? (
        <FilterChip label={t("hideOwnedChip")} onRemove={() => onChange({ hideOwned: false })} />
      ) : null}
      <Button variant="ghost" size="sm" onClick={onClearAll}>
        {t("clearAll")}
      </Button>
    </div>
  );
}
