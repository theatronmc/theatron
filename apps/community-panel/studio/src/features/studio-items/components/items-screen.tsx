"use client";

import { useTranslations } from "next-intl";
import { PermissionStyledText } from "@/components/ui/permission-styled-text-controls";

import { useState, type CSSProperties } from "react";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { Box, Info, Plus, Search } from "lucide-react";
import type { CustomItemOrigin, ItemRarity } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import GuardedLink from "@/components/navigation/guarded-link";
import { ItemPreviewProvider } from "@/components/item-display/item-preview-context";
import { useCustomItems } from "@/features/studio-items/api/custom-items";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerPublicationReview } from "@/hooks/use-server-publication-state";
import { CatalogPager } from "@/components/item-display/catalog-pager";
import { RarityBadge, RaritySelect, rarityCardStyle } from "@/components/item-display/item-rarity";
import { BedrockCoverageBadge } from "@/components/item-display/bedrock-coverage";
import { ItemAssetPreview } from "@/components/item-editor/item-asset-preview";
import { cn } from "@/components/ui/utils";

const PAGE_SIZE = 20;

type OriginTab = CustomItemOrigin | "all";

export function ItemsScreen({ serverId }: Readonly<{ serverId: string }>) {
  const t = useTranslations("ItemCatalog");
  const [search, setSearch] = useState("");
  const [origin, setOrigin] = useState<OriginTab>("all");
  const [rarity, setRarity] = useState<ItemRarity>();
  const [offset, setOffset] = useState(0);
  const originFilter = origin === "all" ? undefined : origin;
  const items = useCustomItems({
    search,
    origin: rarity ? "redeemed" : originFilter,
    rarity,
    limit: PAGE_SIZE,
    offset,
  });
  const filtered = Boolean(search || rarity) || origin !== "all";
  const publication = useServerPublicationReview(serverId);
  const unpublishedKeys = new Set(
    publication.data?.diff.groups
      .find((group) => group.id === "items")
      ?.changes.filter((change) => change.type === "added")
      .map((change) => change.key) ?? [],
  );
  const { isWorkspaceAdmin: canCreate } = useAuthorization();
  const base = `/workspace/servers/${serverId}/studio/items`;

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden p-4 sm:p-6 lg:p-8">
      <div className="mx-auto flex min-h-0 w-full max-w-[1800px] flex-1 flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-3 text-2xl font-semibold">
              <Box className="size-7 text-primary" />
              {t("title")}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
          {canCreate && (
            <Button asChild>
              <GuardedLink href={`${base}/new`}>
                <Plus className="size-4" />
                {t("create")}
              </GuardedLink>
            </Button>
          )}
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-4 top-3.5 size-4 text-muted-foreground" />
            <Input
              aria-label={t("searchAria")}
              placeholder={t("searchPlaceholder")}
              value={search}
              className="pl-11"
              onChange={(event) => {
                setSearch(event.target.value);
                setOffset(0);
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              value={origin}
              onValueChange={(value) => {
                setOrigin(value as OriginTab);
                if (value === "created") setRarity(undefined);
                setOffset(0);
              }}
            >
              <TabsList aria-label={t("originAria")} className="w-fit">
                <TabsTrigger value="all">{t("all")}</TabsTrigger>
                <TabsTrigger value="created">{t("created")}</TabsTrigger>
                <TabsTrigger value="redeemed">{t("redeemed")}</TabsTrigger>
              </TabsList>
            </Tabs>
            {origin !== "created" && (
              <RaritySelect
                value={rarity}
                className="w-52"
                onChange={(next) => {
                  setRarity(next);
                  setOffset(0);
                }}
              />
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {items.isError ? (
            <div
              role="alert"
              className="flex flex-1 flex-col items-center justify-center gap-3 rounded-[28px] bg-surface p-8 text-center"
            >
              <p>{t("loadError")}</p>
              <Button variant="secondary" onClick={() => void items.refetch()}>
                {t("tryAgain")}
              </Button>
            </div>
          ) : (
            <SkeletonReveal
              loading={items.isPending}
              className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>*]:min-h-0"
              skeleton={<ItemCatalogSkeleton />}
            >
              {items.data ? (
                <ItemPreviewProvider>
                  <div className="flex h-full min-h-0 flex-col">
                    {items.data.data.length === 0 ? (
                      <div className="flex flex-1 flex-col items-center justify-center rounded-[28px] bg-surface p-12 text-center">
                        <Box className="mx-auto mb-4 size-10 text-primary" />
                        <h2 className="font-semibold">{filtered ? t("noneFound") : t("emptyTitle")}</h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {filtered ? t("tryChanging") : t("createFirst")}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="stagger-children -mt-6 -mb-6 grid min-h-0 flex-1 content-start items-stretch gap-4 overflow-y-auto pt-6 pb-12 scroll-fade-y sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
                          {items.data.data.map((item, index) => {
                            const unpublished = unpublishedKeys.has(item.key);
                            return (
                              <article
                                key={item.id}
                                data-testid="item-catalog-entry"
                                className={cn(
                                  "relative flex h-full min-w-0 flex-col rounded-[28px] border bg-surface p-5",
                                  unpublished ? "border-dotted border-status-warning" : "border-transparent",
                                )}
                                style={{ ...rarityCardStyle(item.rarity), "--stagger-index": index } as CSSProperties}
                              >
                                <div className="absolute top-4 left-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-1.5">
                                  <RarityBadge rarity={item.rarity} />
                                  {item.bedrockCoverage ? (
                                    <BedrockCoverageBadge
                                      coverage={item.bedrockCoverage}
                                      className="px-2.5 py-1 backdrop-blur-md"
                                    />
                                  ) : null}
                                </div>
                                <ItemAssetPreview
                                  textureHash={item.textureHash}
                                  textureHashes={item.textureHashes}
                                  modelHash={item.modelHash}
                                  className="h-64 w-full"
                                />
                                <div className="mt-4 flex flex-1 flex-col gap-2 text-center">
                                  <div className="flex min-w-0 items-center justify-center gap-2">
                                    <h2 className="min-w-0 break-words font-semibold">
                                      <PermissionStyledText
                                        value={item.nameStyle ? { text: item.name, ...item.nameStyle } : undefined}
                                        fallback={item.name}
                                      />
                                    </h2>
                                    {unpublished && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <button
                                            type="button"
                                            aria-label={t("unpublishedAria")}
                                            className="shrink-0 text-status-warning outline-none transition-opacity hover:opacity-75 focus-visible:ring-2 focus-visible:ring-status-warning"
                                          >
                                            <Info className="size-4" />
                                          </button>
                                        </TooltipTrigger>
                                        <TooltipContent side="top" sideOffset={8}>
                                          {t("unpublished")}
                                        </TooltipContent>
                                      </Tooltip>
                                    )}
                                  </div>
                                  {item.description || !item.official ? (
                                    <p className="line-clamp-2 text-sm text-muted-foreground">
                                      {item.description || t("personal")}
                                    </p>
                                  ) : null}
                                  <Button asChild variant="secondary" className="mt-auto w-full">
                                    <GuardedLink href={`${base}/${item.id}`}>
                                      {t("view")}
                                      <span className="sr-only">: {item.name}</span>
                                    </GuardedLink>
                                  </Button>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                        {items.data.total > 0 && (
                          <CatalogPager
                            label={t("paginationAria")}
                            total={items.data.total}
                            pageSize={PAGE_SIZE}
                            offset={offset}
                            disabled={items.isPlaceholderData}
                            onOffset={setOffset}
                          />
                        )}
                      </>
                    )}
                  </div>
                </ItemPreviewProvider>
              ) : null}
            </SkeletonReveal>
          )}
        </div>
      </div>
    </section>
  );
}

function ItemCatalogSkeleton() {
  return (
    <div className="-mt-6 -mb-6 grid min-h-0 content-start items-stretch gap-4 overflow-hidden pt-6 pb-12 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="bg-surface flex flex-col gap-4 rounded-[28px] border border-transparent p-5">
          <Skeleton className="h-64 w-full animate-none rounded-sm" />
          <Skeleton className="mx-auto h-5 w-2/3 animate-none" />
          <Skeleton className="mx-auto h-4 w-1/2 animate-none" />
          <Skeleton className="mt-2 h-10 w-full animate-none rounded-full" />
        </div>
      ))}
    </div>
  );
}
