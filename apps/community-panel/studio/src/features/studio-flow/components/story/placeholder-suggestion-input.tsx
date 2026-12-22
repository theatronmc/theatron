"use client";

import { useRef, useState } from "react";
import { ListFilter, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import type { PlaceholderSuggestion } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDebouncedValue } from "@/hooks/debounce";
import { usePlaceholderSuggestions } from "@/features/studio-flow/api/get-placeholder-suggestions";
import { useServerLink } from "@/api/server-runtime";
import { useAuthoringServer } from "@/features/authoring-kernel/public";
import {
  groupPlaceholderSuggestions,
  normalizePlaceholderSearch,
  placeholderTemplateMarkers,
  selectedTemplatePending,
} from "./placeholder-suggestions";

export function PlaceholderSuggestionInput({
  value,
  placeholder,
  ariaLabel,
  className,
  error,
  onChange,
  onTemplatePendingChange,
}: Readonly<{
  value: string;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  error?: string;
  onChange: (value: string) => void;
  onTemplatePendingChange?: (pending: boolean) => void;
}>) {
  const t = useTranslations("PlaceholderSuggestions");
  const [open, setOpen] = useState(false);
  const [templateMarkers, setTemplateMarkers] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const change = (next: string) => {
    onChange(next);
    if (templateMarkers.length) {
      const pending = selectedTemplatePending(templateMarkers, next);
      if (!pending) setTemplateMarkers([]);
      onTemplatePendingChange?.(pending);
    }
  };
  const choose = (suggestion: PlaceholderSuggestion) => {
    const markers = placeholderTemplateMarkers(suggestion.placeholder);
    setTemplateMarkers(markers);
    onTemplatePendingChange?.(markers.length > 0);
    onChange(suggestion.placeholder);
    setOpen(false);
    const [marker] = markers;
    if (marker) {
      const start = suggestion.placeholder.indexOf(marker);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(start, start + marker.length);
      });
    }
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
      <Input
        ref={inputRef}
        aria-label={ariaLabel}
        className={className}
        placeholder={placeholder}
        value={value}
        onInput={(event) => change(event.currentTarget.value)}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label={t("suggestions")}>
            <ListFilter className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96 p-3">
          {open ? <PlaceholderSuggestionPicker onChoose={choose} /> : null}
        </PopoverContent>
      </Popover>
      {error ? <p className="text-destructive-text col-span-2 text-xs">{error}</p> : null}
      {templateMarkers.length ? (
        <p className="text-destructive-text col-span-2 text-xs">{t("replaceParameters")}</p>
      ) : null}
    </div>
  );
}

function PlaceholderSuggestionPicker({
  onChoose,
}: Readonly<{ onChoose: (suggestion: PlaceholderSuggestion) => void }>) {
  const t = useTranslations("PlaceholderSuggestions");
  const { serverId } = useAuthoringServer();
  const link = useServerLink(serverId);
  const liveConnectionToken = link.data?.liveConnectionToken ?? null;
  if (link.isPending)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t("loading")}
      </p>
    );
  if (!liveConnectionToken) return <Unavailable />;
  return <ConnectedPicker serverId={serverId} liveConnectionToken={liveConnectionToken} onChoose={onChoose} />;
}

function ConnectedPicker({
  serverId,
  liveConnectionToken,
  onChoose,
}: Readonly<{
  serverId: string;
  liveConnectionToken: string;
  onChoose: (suggestion: PlaceholderSuggestion) => void;
}>) {
  const t = useTranslations("PlaceholderSuggestions");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [search, setSearch] = useState("");
  const normalizedSearch = useDebouncedValue(normalizePlaceholderSearch(search), 250);
  const query = usePlaceholderSuggestions({ serverId, liveConnectionToken, requestId, search: normalizedSearch });
  const pages = query.data?.pages ?? [];
  const items = pages.flatMap((page) => (page.status === "ready" ? page.items : []));
  const first = pages[0];
  const grouped = groupPlaceholderSuggestions(items);
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input
          aria-label={t("search")}
          className="pl-9"
          value={search}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
      </div>
      {query.isPending ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("loading")}
        </p>
      ) : null}
      {query.isError || first?.status === "unavailable" ? (
        <Unavailable retry={() => setRequestId(crypto.randomUUID())} />
      ) : null}
      {first?.status === "ready" ? (
        <div
          className="max-h-72 overflow-y-auto"
          onScroll={(event) => {
            const target = event.currentTarget;
            if (
              target.scrollHeight - target.scrollTop - target.clientHeight < 80 &&
              query.hasNextPage &&
              !query.isFetchingNextPage
            ) {
              void query.fetchNextPage();
            }
          }}
        >
          {grouped.length === 0 ? (
            <p className="text-muted-foreground py-3 text-sm">{t("noSuggestions")}</p>
          ) : (
            grouped.map(([identifier, suggestions]) => (
              <section key={identifier} aria-label={identifier} className="mb-3">
                <h4 className="text-muted-foreground px-2 py-1 text-xs font-semibold">{identifier}</h4>
                {suggestions.map((suggestion) => (
                  <button
                    type="button"
                    key={suggestion.placeholder}
                    className="hover:bg-surface-raised focus-visible:bg-surface-raised block w-full rounded-xs px-2 py-2 text-left font-mono text-xs outline-none"
                    onClick={() => onChoose(suggestion)}
                  >
                    {suggestion.placeholder}
                  </button>
                ))}
              </section>
            ))
          )}
          {query.isFetchingNextPage ? (
            <p role="status" className="text-muted-foreground py-2 text-sm">
              {t("loadingMore")}
            </p>
          ) : null}
          {query.isFetchNextPageError ? (
            <Button type="button" variant="ghost" className="w-full" onClick={() => void query.fetchNextPage()}>
              {t("tryAgain")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Unavailable({ retry }: Readonly<{ retry?: () => void }>) {
  const t = useTranslations("PlaceholderSuggestions");
  return (
    <div role="status" className="space-y-2 text-sm">
      <p className="text-muted-foreground">{t("unavailable")}</p>
      {retry ? (
        <Button type="button" variant="ghost" size="sm" onClick={retry}>
          {t("tryAgain")}
        </Button>
      ) : null}
    </div>
  );
}
