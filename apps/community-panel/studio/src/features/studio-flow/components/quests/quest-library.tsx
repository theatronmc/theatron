"use client";

import { BookOpenText, ListTree, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CompositionComponentSummary } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function QuestLibrary({
  quests,
  search,
  selectedId,
  isLoading,
  loadError = false,
  onSearchChange,
  onSelect,
  onCreate,
}: Readonly<{
  quests: Array<Pick<CompositionComponentSummary, "id" | "label">>;
  search: string;
  selectedId: string | null;
  isLoading: boolean;
  loadError?: boolean;
  onSearchChange: (search: string) => void;
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
  onCreate: (trigger: HTMLButtonElement) => void;
}>) {
  const t = useTranslations("QuestLibrary");
  return (
    <aside
      data-testid="quest-library"
      className="glass group relative z-20 flex max-h-56 min-h-0 w-full shrink-0 overflow-hidden transition-[width] duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)] md:h-full md:max-h-none md:w-14 md:hover:w-72 md:focus-within:w-72"
    >
      <div className="flex min-h-0 min-w-72 flex-1 flex-col p-2">
        <div className="flex items-center justify-between gap-3 px-3 py-3">
          <div className="flex items-center gap-3">
            <span data-compact-quest-icon className="text-primary grid w-4 shrink-0 place-items-center">
              <ListTree className="size-4" />
            </span>
            <div className="transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
              <h1 className="text-lg font-semibold">{t("quest")}</h1>
              <p className="text-muted-foreground text-xs">{t("subtitle")}</p>
            </div>
          </div>
        </div>
        <label className="relative block md:hidden md:group-hover:block md:group-focus-within:block">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
          <Input
            aria-label={t("searchAria")}
            className="pl-11"
            placeholder={t("searchPlaceholder")}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </label>
        <div
          className="scrollbar-hide scroll-fade-y min-h-0 flex-1 space-y-1 overflow-y-auto pt-3 pb-6 [--scroll-fade-bottom:1.5rem] [--scroll-fade-top:0.75rem]"
          aria-label={t("listAria")}
        >
          {loadError ? (
            <p role="alert" className="text-status-danger px-3 py-6 text-center text-sm">
              {t("loadError")}
            </p>
          ) : null}
          {!isLoading && !loadError
            ? quests.map((quest) => (
                <Button
                  key={quest.id}
                  variant="ghost"
                  aria-label={quest.label}
                  title={quest.label}
                  data-quest-library-item={quest.id}
                  aria-pressed={quest.id === selectedId}
                  className={cn(
                    "h-auto w-full justify-start rounded-xs px-3 py-3 text-left hover:bg-transparent",
                    quest.id === selectedId
                      ? "text-primary hover:text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={(event) => onSelect(quest.id, event.currentTarget)}
                >
                  <BookOpenText className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                    {quest.label}
                  </span>
                </Button>
              ))
            : null}
          {!isLoading && !loadError && !quests.length ? (
            <p className="text-muted-foreground px-3 py-6 text-center text-sm">{t("empty")}</p>
          ) : null}
        </div>
        <Button
          variant="ghost"
          className="text-primary mt-2 w-full justify-start px-3"
          aria-label={t("create")}
          title={t("create")}
          onClick={(event) => onCreate(event.currentTarget)}
        >
          <Plus className="size-4 shrink-0" />
          <span className="transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            {t("create")}
          </span>
        </Button>
      </div>
    </aside>
  );
}
