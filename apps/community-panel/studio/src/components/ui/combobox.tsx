"use client";

import * as React from "react";
import { Check, ChevronsUpDown, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/components/ui/utils";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface ComboboxItem {
  value: string;
  label: string;
  textureUrl?: string;
  group?: string;
  keywords?: readonly string[];
  [key: string]: unknown;
}

export function comboboxOptionLabel(item: ComboboxItem): string {
  return item.label;
}

export function toggleComboboxValue(values: string[], value: string): string[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

export function selectedComboboxItems(items: ComboboxItem[], values: string[]): ComboboxItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!values.includes(item.value) || seen.has(item.value)) return false;
    seen.add(item.value);
    return true;
  });
}

export function groupComboboxItems(items: ComboboxItem[]): Array<[string | null, ComboboxItem[]]> {
  const groups = new Map<string | null, ComboboxItem[]>();
  for (const item of items) {
    const group = item.group ?? null;
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  return [...groups.entries()];
}

export function shouldRequestRemoteComboboxSearch(search: string, minSearchLength: number): boolean {
  const length = search.trim().length;
  return length === 0 || length >= minSearchLength;
}

export const COMBOBOX_POPOVER_PROPS = { modal: true } as const;
export const MULTI_COMBOBOX_POPOVER_PROPS = COMBOBOX_POPOVER_PROPS;
export const COMBOBOX_TRIGGER_CLASS = "bg-surface-raised data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:ring-ring/50 aria-invalid:shadow-[inset_0_0_0_2px_var(--destructive)] aria-invalid:ring-destructive/50 flex h-control-md w-full min-w-0 items-center justify-between gap-2 rounded-full border-0 px-4 py-2 text-sm whitespace-nowrap transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50";

interface ComboboxProps {
  items: ComboboxItem[];
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  renderItem?: (item: ComboboxItem) => React.ReactNode;
  renderSelectedItem?: (item: ComboboxItem) => React.ReactNode;
  onSearchChange?: (search: string) => void;
  minSearchLength?: number;
  debounceMs?: number;
  allowCustom?: boolean;
  customItemLabel?: (value: string) => string;
  loading?: boolean;
  hasNextPage?: boolean;
  loadingNextPage?: boolean;
  onLoadMore?: () => void;
  onOpenChange?: (open: boolean) => void;
  errorMessage?: string;
  onRetry?: () => void;
}

export function Combobox({
  items,
  value,
  onValueChange,
  placeholder: placeholderProp,
  searchPlaceholder: searchPlaceholderProp,
  emptyMessage: emptyMessageProp,
  disabled = false,
  className,
  ariaLabel,
  renderItem,
  renderSelectedItem,
  onSearchChange,
  minSearchLength = 0,
  debounceMs = 300,
  allowCustom = false,
  customItemLabel: customItemLabelProp,
  loading = false,
  hasNextPage = false,
  loadingNextPage = false,
  onLoadMore,
  onOpenChange,
  errorMessage,
  onRetry,
}: ComboboxProps) {
  const t = useTranslations("UiCombobox");
  const placeholder = placeholderProp ?? t("select");
  const searchPlaceholder = searchPlaceholderProp ?? t("search");
  const emptyMessage = emptyMessageProp ?? t("empty");
  const customItemLabel = customItemLabelProp ?? ((value: string) => t("create", { value }));
  const [open, setOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const debounceRef = React.useRef<ReturnType<typeof setTimeout>>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [popoverWidth, setPopoverWidth] = React.useState<number | undefined>(
    undefined,
  );

  const selectedItem = React.useMemo(
    () => items.find((item) => item.value === value),
    [items, value],
  );

  const filteredItems = React.useMemo(() => {
    if (onSearchChange) {
      if (shouldRequestRemoteComboboxSearch(searchQuery, minSearchLength)) {
        return items;
      }
      if (value && selectedItem) {
        return [selectedItem];
      }
      return [];
    }

    if (!searchQuery.trim()) {
      if (minSearchLength === 0) return items;
      if (value && selectedItem) {
        return [selectedItem];
      }
      return [];
    }
    if (searchQuery.length < minSearchLength) {
      if (value && selectedItem) {
        return [selectedItem];
      }
      return [];
    }
    const query = searchQuery.toLowerCase();
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(query) ||
        item.value.toLowerCase().includes(query) ||
        (item.keywords ?? []).some((keyword) => keyword.toLowerCase().includes(query)),
    );
  }, [
    items,
    searchQuery,
    minSearchLength,
    value,
    selectedItem,
    onSearchChange,
  ]);

  React.useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    if (open && onSearchChange && shouldRequestRemoteComboboxSearch(searchQuery, minSearchLength)) {
      if (searchQuery.trim().length === 0) {
        onSearchChange("");
      } else {
        debounceRef.current = setTimeout(() => {
          onSearchChange(searchQuery.trim());
        }, debounceMs);
      }
    }

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [open, searchQuery, onSearchChange, minSearchLength, debounceMs]);

  React.useEffect(() => {
    if (open && triggerRef.current) {
      const width = triggerRef.current.offsetWidth;
      setPopoverWidth(width);
    }
  }, [open]);

  function handleSelect(currentValue: string) {
    const newValue = currentValue === value ? "" : currentValue;
    onValueChange?.(newValue);
    setOpen(false);
    setSearchQuery("");
  }

  const customValue = searchQuery.trim();
  const groupedItems = React.useMemo(
    () => groupComboboxItems(filteredItems),
    [filteredItems],
  );
  const showCustomItem =
    allowCustom &&
    customValue.length > 0 &&
    !items.some(
      (item) =>
        item.value.toLowerCase() === customValue.toLowerCase() ||
        item.label.toLowerCase() === customValue.toLowerCase(),
    );

  function defaultRenderItem(item: ComboboxItem) {
    return (
      <div className="flex items-center gap-2 flex-1 min-w-0">
        {item.textureUrl && (
          <img
            src={item.textureUrl}
            alt={item.label}
            className="w-6 h-6 object-contain"
            style={{ imageRendering: "pixelated" }}
          />
        )}
        <div className="flex-1 min-w-0">
          <div className="font-medium text-sm truncate">
            {comboboxOptionLabel(item)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Popover {...COMBOBOX_POPOVER_PROPS} open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      onOpenChange?.(nextOpen);
      if (!nextOpen) setSearchQuery("");
    }}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            COMBOBOX_TRIGGER_CLASS,
            className,
          )}
        >
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {selectedItem && renderSelectedItem ? renderSelectedItem(selectedItem) : <>{selectedItem?.textureUrl && (
              <img
                src={selectedItem.textureUrl}
                alt={selectedItem.label}
                className="w-4 h-4 object-contain"
                style={{ imageRendering: "pixelated" }}
              />
            )}
            <span className="truncate">
              {selectedItem ? selectedItem.label : placeholder}
            </span></>}
          </div>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="glass z-[120] rounded-md border-0 p-2 shadow-float"
        align="start"
        style={{ width: popoverWidth ? `${popoverWidth}px` : undefined }}
      >
        <Command
          shouldFilter={!onSearchChange}
          className="rounded-sm bg-transparent"
        >
          <CommandInput
            placeholder={searchPlaceholder}
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList className="overscroll-contain">
            <CommandEmpty>
              {errorMessage
                ? null
                : loading
                ? t("loading")
                : showCustomItem
                ? null
                : searchQuery.length >= minSearchLength
                  ? emptyMessage
                  : t("typeAtLeast", { count: minSearchLength })}
            </CommandEmpty>
            {groupedItems.map(([group, groupItems]) => (
              <CommandGroup key={group ?? "ungrouped"} heading={group ?? undefined}>
                {groupItems.map((item) => (
                  <CommandItem
                    key={item.value}
                    value={item.value}
                    keywords={[item.label, item.value, ...(item.keywords ?? [])]}
                    onSelect={handleSelect}
                    className="rounded-sm data-[selected=true]:text-foreground"
                  >
                    {renderItem ? renderItem(item) : defaultRenderItem(item)}
                    <Check
                      className={cn(
                        "ml-auto h-4 w-4",
                        value === item.value ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            <CommandGroup>
              {showCustomItem ? (
                <CommandItem
                  value={`create-${customValue}`}
                  onSelect={() => {
                    onValueChange?.(customValue);
                    setOpen(false);
                    setSearchQuery("");
                  }}
                  className="rounded-sm data-[selected=true]:text-foreground"
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {customItemLabel(customValue)}
                  </span>
                </CommandItem>
              ) : null}
            </CommandGroup>
            {hasNextPage && onLoadMore ? (
              <CommandGroup>
                <CommandItem
                  value="__load-more__"
                  disabled={loadingNextPage}
                  onSelect={() => onLoadMore()}
                  className="text-primary justify-center rounded-sm data-[selected=true]:text-primary"
                >
                  {loadingNextPage ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  {loadingNextPage ? t("loading") : t("loadMore")}
                </CommandItem>
              </CommandGroup>
            ) : null}
            {errorMessage && onRetry ? (
              <CommandGroup>
                <div className="text-muted-foreground px-3 py-2 text-xs">{errorMessage}</div>
                <CommandItem
                  value="__retry__"
                  onSelect={() => onRetry()}
                  className="text-primary justify-center rounded-sm data-[selected=true]:text-primary"
                >
                  {t("tryAgain")}
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

interface MultiComboboxProps {
  items: ComboboxItem[];
  values: string[];
  onValuesChange: (values: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function MultiCombobox({
  items,
  values,
  onValuesChange,
  placeholder: placeholderProp,
  searchPlaceholder: searchPlaceholderProp,
  emptyMessage: emptyMessageProp,
  disabled = false,
  className,
  ariaLabel,
}: MultiComboboxProps) {
  const t = useTranslations("UiCombobox");
  const placeholder = placeholderProp ?? t("select");
  const searchPlaceholder = searchPlaceholderProp ?? t("search");
  const emptyMessage = emptyMessageProp ?? t("empty");
  const [open, setOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  const selectedItems = React.useMemo(
    () => selectedComboboxItems(items, values),
    [items, values],
  );
  const filteredItems = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return items;
    return items.filter((item) =>
      [item.label, item.value, item.group, ...(item.keywords ?? [])]
        .filter(Boolean)
        .some((term) => String(term).toLowerCase().includes(query)),
    );
  }, [items, searchQuery]);
  const groupedItems = React.useMemo(() => {
    const groups = new Map<string, ComboboxItem[]>();
    for (const item of filteredItems) {
      const group = item.group ?? "";
      groups.set(group, [...(groups.get(group) ?? []), item]);
    }
    return [...groups.entries()];
  }, [filteredItems]);
  const summary =
    selectedItems.length === 0
      ? placeholder
      : selectedItems.length === 1
        ? selectedItems[0]?.label
        : t("selectedCount", { count: selectedItems.length });

  return (
    <Popover
      {...MULTI_COMBOBOX_POPOVER_PROPS}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearchQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            COMBOBOX_TRIGGER_CLASS,
            className,
          )}
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-left",
              selectedItems.length === 0 && "text-muted-foreground",
            )}
          >
            {summary}
          </span>
          <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="glass z-[120] w-[var(--radix-popover-trigger-width)] rounded-md border-0 p-2 shadow-float"
      >
        <Command shouldFilter={false} className="rounded-sm bg-transparent">
          <CommandInput
            placeholder={searchPlaceholder}
            value={searchQuery}
            onValueChange={setSearchQuery}
          />
          <CommandList aria-multiselectable="true">
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {groupedItems.map(([group, groupItems]) => (
              <CommandGroup key={group || "items"} heading={group || undefined}>
                {groupItems.map((item) => {
                  const selected = values.includes(item.value);
                  return (
                    <CommandItem
                      key={`${group}:${item.value}`}
                      value={`${group} ${item.label} ${item.value}`}
                      onSelect={() =>
                        onValuesChange(toggleComboboxValue(values, item.value))
                      }
                      aria-selected={selected}
                      className="rounded-sm data-[selected=true]:text-foreground"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {item.label}
                      </span>
                      <Check
                        className={cn(
                          "size-4 shrink-0",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
