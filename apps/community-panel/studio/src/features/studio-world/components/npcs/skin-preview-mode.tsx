"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight, Info, Search, Shirt } from "lucide-react";
import { useTranslations } from "next-intl";
import type { NpcSkinSource } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { useWorkspaceLinks } from "@/components/navigation/workspace-links";
import Link from "@/components/navigation/guarded-link";
import { usePresetSkin, usePresetSkins } from "@/api/preset-skins";
import { FloatingPanel } from "./floating-panel";
import { categoryFilterItems, categoryLabel, subcategoryFilterItems } from "./skin-catalog-filters";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { NpcCatalogCard } from "./npc-catalog-card";

const PAGE_SIZE = 9;

export interface SkinPreviewCandidate {
  source: NpcSkinSource;
  sourceUrl?: string;
}

type PageToken = number | "leading-ellipsis" | "trailing-ellipsis";

function pageTokens(current: number, total: number): PageToken[] {
  if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  const visible = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const tokens: PageToken[] = [];
  for (const page of visible) {
    const previous = tokens.at(-1);
    if (typeof previous === "number" && page - previous > 1) {
      tokens.push(previous === 1 ? "leading-ellipsis" : "trailing-ellipsis");
    }
    tokens.push(page);
  }
  return tokens;
}

export function SkinPreviewMode({
  initialSource,
  constraintsRef,
  onPreviewChange,
  onApply,
  onCancel,
}: {
  initialSource: NpcSkinSource | null;
  constraintsRef: RefObject<HTMLElement | null>;
  onPreviewChange: (candidate: SkinPreviewCandidate) => void;
  onApply: (source: NpcSkinSource) => void;
  onCancel: () => void;
}) {
  const catalogHref = useWorkspaceLinks()?.catalog;
  const t = useTranslations("NpcSkinCatalog");
  const [candidate, setCandidate] = useState<NpcSkinSource>(() =>
    initialSource?.type === "preset" ? initialSource : { type: "preset", presetKey: "" },
  );
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState<string>();
  const [subcategory, setSubcategory] = useState<string>();
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebouncedQuery(query.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timeout);
  }, [query]);

  const catalog = usePresetSkins({ search: debouncedQuery, category, subcategory, limit: PAGE_SIZE, offset });
  const selectedPresetQuery = usePresetSkin(
    candidate.type === "preset" && candidate.presetKey ? candidate.presetKey : null,
  );
  const selectedPreset = selectedPresetQuery.data ?? null;
  const totalPages = Math.max(1, Math.ceil((catalog.data?.total ?? 0) / PAGE_SIZE));
  const currentPage = Math.min(totalPages, Math.floor(offset / PAGE_SIZE) + 1);
  const pagination = useMemo(() => pageTokens(currentPage, totalPages), [currentPage, totalPages]);

  useEffect(() => {
    onPreviewChange({ source: candidate, sourceUrl: selectedPreset?.sourceUrl });
  }, [candidate, onPreviewChange, selectedPreset?.sourceUrl]);

  const goToPage = (page: number) => setOffset((page - 1) * PAGE_SIZE);

  return (
    <div data-testid="skin-preview-mode" className="contents">
      <FloatingPanel
        icon={Shirt}
        title={t("title")}
        initial={{ top: 24, left: 24 }}
        width={552}
        fill
        constraintsRef={constraintsRef}
        initialOpen
      >
        <div className="flex min-h-full flex-col pt-1">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchAria")}
              className="h-10 pl-9"
            />
          </div>

          <Combobox
            items={categoryFilterItems(catalog.data?.categories ?? [], t("allCategories"))}
            value={category ?? "all"}
            onValueChange={(value) => {
              setCategory(value === "all" ? undefined : value);
              setSubcategory(undefined);
              setOffset(0);
            }}
            ariaLabel={t("category")}
            placeholder={t("allCategories")}
            searchPlaceholder={t("searchCategories")}
            emptyMessage={t("noCategory")}
            className="mt-3 h-10 text-xs"
          />

          {category ? (
            <Combobox
              items={subcategoryFilterItems(catalog.data?.subcategories ?? [], t("all"))}
              value={subcategory ?? "all"}
              onValueChange={(value) => {
                setSubcategory(value && value !== "all" ? value : undefined);
                setOffset(0);
              }}
              ariaLabel={t("subcategory")}
              placeholder={t("all")}
              searchPlaceholder={t("searchSubcategories")}
              emptyMessage={t("noSubcategory")}
              className="mt-2 h-9 text-xs"
            />
          ) : null}

          <div className="my-5 flex min-h-0 flex-1 flex-col">
            {catalog.data ? (
              <p className="text-muted-foreground mb-2 text-[11px]">{t("available", { count: catalog.data.total })}</p>
            ) : null}

            <SkeletonReveal
              loading={catalog.isPending}
              className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>*]:min-h-0"
              skeleton={
                <div className="grid grid-cols-3 content-start gap-2" aria-label={t("loading")}>
                  {Array.from({ length: PAGE_SIZE }, (_, index) => (
                    <div key={index} className="bg-surface-raised aspect-[4/5] rounded-2xl" />
                  ))}
                </div>
              }
            >
              {catalog.isError ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs">
                  <p>{t("unavailable")}</p>
                  <Button size="sm" variant="ghost" onClick={() => catalog.refetch()}>
                    {t("tryAgain")}
                  </Button>
                </div>
              ) : catalog.data?.items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  {debouncedQuery || category ? (
                    <p className="text-muted-foreground text-xs">{t("noMatch")}</p>
                  ) : (
                    <>
                      <p className="text-xs font-medium">{t("emptyTitle")}</p>
                      {catalogHref && (
                        <>
                          <p className="text-muted-foreground text-xs">{t("emptyHint")}</p>
                          <Button size="sm" variant="secondary" asChild>
                            <Link href={catalogHref}>{t("openStore")}</Link>
                          </Button>
                        </>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="stagger-children grid grid-cols-3 content-start gap-2">
                  {catalog.data?.items.map((item, index) => {
                    const selected = candidate.type === "preset" && candidate.presetKey === item.key;
                    return (
                      <NpcCatalogCard
                        key={item.key}
                        index={index}
                        testId="preset-skin-card"
                        image={item.thumbnailUrl}
                        imageFit="contain"
                        eyebrow={categoryLabel(item.category)}
                        label={item.label}
                        selected={selected}
                        onClick={() => setCandidate({ type: "preset", presetKey: item.key })}
                      />
                    );
                  })}
                </div>
              )}
            </SkeletonReveal>
          </div>

          <nav
            data-testid="skin-catalog-pagination"
            aria-label={t("pagination")}
            className="bg-transparent sticky bottom-0 z-10 mt-auto flex items-center justify-center gap-1 pt-3 pb-1"
          >
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t("previousPage")}
              disabled={currentPage === 1}
              onClick={() => goToPage(currentPage - 1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            {pagination.map((token) =>
              typeof token === "number" ? (
                <Button
                  key={token}
                  size="icon"
                  variant={token === currentPage ? "default" : "ghost"}
                  className="size-8 text-xs"
                  aria-label={t("page", { number: token })}
                  aria-current={token === currentPage ? "page" : undefined}
                  onClick={() => goToPage(token)}
                >
                  {token}
                </Button>
              ) : (
                <span key={token} className="text-muted-foreground flex size-8 items-center justify-center text-xs">
                  …
                </span>
              ),
            )}
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t("nextPage")}
              disabled={currentPage === totalPages || !catalog.data?.total}
              onClick={() => goToPage(currentPage + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </nav>
        </div>
      </FloatingPanel>

      <FloatingPanel
        icon={Info}
        title={t("selectionPreview")}
        initial={{ top: 24, right: 24 }}
        width={380}
        fill
        constraintsRef={constraintsRef}
        initialOpen
      >
        <div className="flex min-h-full flex-col pt-1">
          <section aria-label={t("selectedSkin")}>
            {selectedPreset ? (
              <div className="bg-surface-raised flex gap-3 rounded-[28px] p-3">
                <div className="bg-background/45 shadow-float flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-md">
                  <RawImage src={selectedPreset.thumbnailUrl} alt="" className="size-full object-contain p-1" />
                </div>
                <div className="min-w-0 flex-1 py-1">
                  <p className="text-primary truncate text-[11px] font-semibold">
                    {categoryLabel(selectedPreset.category)}
                  </p>
                  <p className="mt-0.5 truncate text-sm font-medium">{selectedPreset.label}</p>
                  <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-relaxed">
                    {selectedPreset.description ?? t("noDescription")}
                  </p>
                  <p className="text-muted-foreground mt-2 text-[10px]">{categoryLabel(selectedPreset.subcategory)}</p>
                </div>
              </div>
            ) : (
              <div className="border-border/50 text-muted-foreground flex min-h-32 items-center justify-center rounded-2xl border border-dashed px-6 text-center text-xs">
                {t("selectHint")}
              </div>
            )}
          </section>

          <section className="mt-5" aria-labelledby="skin-details-heading">
            <h3 id="skin-details-heading" className="text-[11px] font-semibold tracking-[0.12em] uppercase">
              {t("details")}
            </h3>
            {selectedPreset ? (
              <dl className="border-border/50 mt-3 border-t text-xs">
                <div className="border-border/50 flex items-center justify-between gap-4 border-b py-3">
                  <dt className="text-muted-foreground">{t("category")}</dt>
                  <dd>{categoryLabel(selectedPreset.category)}</dd>
                </div>
                <div className="border-border/50 flex items-center justify-between gap-4 border-b py-3">
                  <dt className="text-muted-foreground">{t("subcategory")}</dt>
                  <dd>{categoryLabel(selectedPreset.subcategory)}</dd>
                </div>
                <div className="border-border/50 flex items-center justify-between gap-4 border-b py-3">
                  <dt className="text-muted-foreground">{t("model")}</dt>
                  <dd>{selectedPreset.model === "slim" ? t("modelSlim") : t("modelClassic")}</dd>
                </div>
              </dl>
            ) : null}
          </section>

          <div className="border-border/50 mt-auto space-y-2 border-t pt-4">
            <Button
              className="w-full"
              disabled={!selectedPreset || selectedPresetQuery.isError}
              onClick={() => onApply(candidate)}
            >
              {t("apply")}
            </Button>
            <Button variant="ghost" className="w-full" onClick={onCancel}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      </FloatingPanel>
    </div>
  );
}
