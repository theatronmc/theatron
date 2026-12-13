"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import type {
  PermissionCatalogItemView,
  PermissionNodePresentation,
} from "@apeyron-engineering/shared-types";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { normalizePermissionNode } from "@/features/permissions/utils/permission-presentation-model";
import {
  PermissionKindBadge,
  PermissionNodeLabel,
  permissionAccessibleName,
  presentationForCatalogItem,
} from "./permission-node-presentation";

interface PermissionCatalogBrowserProps {
  assignedNodes: ReadonlySet<string>;
  curatedItems: PermissionCatalogItemView[];
  searchItems: PermissionCatalogItemView[];
  presentationsByNode: ReadonlyMap<string, PermissionNodePresentation>;
  search: string;
  open?: boolean;
  pending: boolean;
  error: boolean;
  onOpenChange?: (open: boolean) => void;
  onSearchChange: (value: string) => void;
  onRetry?: () => void;
  onAdd: (
    item: Pick<PermissionCatalogItemView, "node" | "presentation">,
    presentation?: PermissionNodePresentation,
  ) => void;
}

const CATEGORY_ORDER = [
  "Players and chat",
  "Moderation and access",
  "Player state and inventory",
  "World and gameplay",
  "Building, entities, and data",
  "Automation and server",
  "Minecraft",
  "Bukkit and Paper",
  "Theatron",
] as const;

export function PermissionCatalogBrowser({
  assignedNodes,
  curatedItems,
  searchItems,
  presentationsByNode,
  search,
  open: controlledOpen,
  pending,
  error,
  onOpenChange,
  onSearchChange,
  onRetry,
  onAdd,
}: PermissionCatalogBrowserProps) {
  const t = useTranslations("PermissionCatalog");
  const rootRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const categoryScrollerRef = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [overlayPosition, setOverlayPosition] = useState<{
    left: number;
    top: number;
    width: number;
  } | null>(null);
  const [internalOpen, setInternalOpen] = useState(
    () => search.trim().length > 0,
  );
  const [activeCategory, setActiveCategory] = useState("All");
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const open = controlledOpen ?? internalOpen;
  const normalizedSearch = search.trim();
  const searching = normalizedSearch.length > 0;
  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [controlledOpen, onOpenChange],
  );
  const categories = useMemo(
    () =>
      [
        ...new Set(
          curatedItems
            .map(
              (item) =>
                presentationForCatalogItem(item, presentationsByNode)?.category,
            )
            .filter((category): category is string => Boolean(category)),
        ),
      ].sort(compareCategories),
    [curatedItems, presentationsByNode],
  );
  const visibleItems = useMemo(() => {
    const source = searching ? searchItems : curatedItems;
    return source
      .filter((item) => !assignedNodes.has(normalizePermissionNode(item.node)))
      .filter((item) => {
        if (searching || activeCategory === "All") return true;
        return (
          presentationForCatalogItem(item, presentationsByNode)?.category ===
          activeCategory
        );
      });
  }, [
    activeCategory,
    assignedNodes,
    curatedItems,
    presentationsByNode,
    searchItems,
    searching,
  ]);
  const canAddCustom =
    searching &&
    !pending &&
    !error &&
    visibleItems.length === 0 &&
    !assignedNodes.has(normalizePermissionNode(normalizedSearch));
  const positioned = overlayPosition !== null;

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useEffect(() => {
    if (searching) setActiveCategory("All");
  }, [searching]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target) &&
        !overlayRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("mousedown", closeOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("mousedown", closeOutside);
    };
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) return;
    const anchor = rootRef.current;
    if (!anchor) return;
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const viewportWidth = window.innerWidth || rect.width || 320;
      const width = Math.min(rect.width, Math.max(0, viewportWidth - 16));
      setOverlayPosition({
        left: Math.min(
          Math.max(8, rect.left),
          Math.max(8, viewportWidth - width - 8),
        ),
        top: rect.bottom + 8,
        width,
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      observer.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const scroller = categoryScrollerRef.current;
    if (!scroller) return;
    const update = () => {
      const maxScrollLeft = scroller.scrollWidth - scroller.clientWidth;
      setOverflow({
        left: scroller.scrollLeft > 1,
        right: maxScrollLeft - scroller.scrollLeft > 1,
      });
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [categories, open, portalTarget, positioned]);

  return (
    <div ref={rootRef}>
      <Command
        shouldFilter={false}
        className="h-auto rounded-none bg-transparent [&_[data-slot=command-input-wrapper]]:h-11 [&_[data-slot=command-input-wrapper]]:rounded-full [&_[data-slot=command-input-wrapper]]:border-0 [&_[data-slot=command-input-wrapper]]:bg-surface-raised [&_[data-slot=command-input-wrapper]]:px-4"
      >
        <CommandInput
          aria-label={t("searchLabel")}
          aria-expanded={open}
          placeholder={t("searchPlaceholder")}
          className="h-11 py-1"
          value={search}
          onValueChange={onSearchChange}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
        />
        {open &&
          portalTarget &&
          overlayPosition &&
          createPortal(
            <div
              ref={overlayRef}
              aria-label={t("catalogLabel")}
              className="border-border bg-surface fixed rounded-[18px] border p-2 shadow-2xl"
              style={{ ...overlayPosition, zIndex: 300 }}
            >
              {categories.length > 0 && (
                <CategoryTabs
                  categories={categories}
                  activeCategory={activeCategory}
                  overflow={overflow}
                  scrollerRef={categoryScrollerRef}
                  onSelect={setActiveCategory}
                />
              )}
              <CommandList className="mt-2 max-h-80">
                {error ? (
                  <CatalogError onRetry={onRetry} />
                ) : pending ? (
                  <div className="text-muted-foreground flex min-h-32 items-center justify-center px-4 text-sm">
                    {t("loading")}
                  </div>
                ) : (
                  <CommandGroup>
                    {visibleItems.map((item) => {
                      const presentation = presentationForCatalogItem(
                        item,
                        presentationsByNode,
                      );
                      return (
                        <CommandItem
                          key={item.node}
                          value={item.node}
                          aria-label={permissionAccessibleName(
                            item.node,
                            presentation,
                          )}
                          title={`${item.provenance}${item.description ? ` · ${item.description}` : ""}`}
                          onSelect={() => select(item, presentation)}
                          className="hover:bg-surface-raised flex cursor-pointer gap-3 rounded-[14px] px-3 py-2.5"
                        >
                          <Plus className="text-primary size-4" />
                          <PermissionNodeLabel
                            node={item.node}
                            presentation={presentation}
                            showSummary
                          />
                          <PermissionKindBadge presentation={presentation} />
                          {presentation?.risk === "critical" && (
                            <Badge tone="danger">{t("critical")}</Badge>
                          )}
                          <span className="text-muted-foreground text-xs">
                            {item.provenance}
                          </span>
                        </CommandItem>
                      );
                    })}
                    {canAddCustom && (
                      <CommandItem
                        value={normalizedSearch}
                        aria-label={normalizedSearch}
                        onSelect={() => select({ node: normalizedSearch })}
                        className="hover:bg-surface-raised flex cursor-pointer gap-3 rounded-[14px] px-3 py-2.5"
                      >
                        <Plus className="text-primary size-4" />
                        <PermissionNodeLabel node={normalizedSearch} />
                        <span className="text-muted-foreground text-xs">
                          {t("customNode")}
                        </span>
                      </CommandItem>
                    )}
                    {!pending && !canAddCustom && visibleItems.length === 0 && (
                      <p className="text-muted-foreground py-8 text-center text-sm">
                        {searching ? t("noneFound") : t("noneAvailable")}
                      </p>
                    )}
                  </CommandGroup>
                )}
              </CommandList>
            </div>,
            portalTarget,
          )}
      </Command>
    </div>
  );

  function select(
    item: Pick<PermissionCatalogItemView, "node" | "presentation">,
    presentation?: PermissionNodePresentation,
  ) {
    onAdd(item, presentation);
    onSearchChange("");
  }
}

function CategoryTabs({
  categories,
  activeCategory,
  overflow,
  scrollerRef,
  onSelect,
}: {
  categories: string[];
  activeCategory: string;
  overflow: { left: boolean; right: boolean };
  scrollerRef: RefObject<HTMLDivElement | null>;
  onSelect: (category: string) => void;
}) {
  const t = useTranslations("PermissionCatalog");
  return (
    <div className="relative">
      {/* Fade only: a transform on the wrapper would become the containing block of the absolute control. */}
      <Presence show={overflow.left} enter="fade" initial={false}>
        <ScrollControl
          direction="left"
          onClick={() => scrollCategories(scrollerRef.current, -1)}
        />
      </Presence>
      <Tabs value={activeCategory} onValueChange={onSelect}>
        <TabsList
          ref={scrollerRef}
          className="scrollbar-hide w-full max-w-full justify-start overflow-x-auto"
        >
          {["All", ...categories].map((category) => {
            const label = categoryLabel(category, t);
            return (
              <TabsTrigger
                key={category}
                aria-label={label}
                value={category}
                onClick={(event) => selectCategory(category, event, onSelect)}
              >
                {label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>
      <Presence show={overflow.right} enter="fade" initial={false}>
        <ScrollControl
          direction="right"
          onClick={() => scrollCategories(scrollerRef.current, 1)}
        />
      </Presence>
    </div>
  );
}

function ScrollControl({
  direction,
  onClick,
}: {
  direction: "left" | "right";
  onClick: () => void;
}) {
  const t = useTranslations("PermissionCatalog");
  const left = direction === "left";
  return (
    <div
      className={
        left
          ? "from-surface pointer-events-none absolute inset-y-0 left-0 z-10 flex w-16 items-center bg-gradient-to-r to-transparent pl-1"
          : "from-surface pointer-events-none absolute inset-y-0 right-0 z-10 flex w-16 items-center justify-end bg-gradient-to-l to-transparent pr-1"
      }
    >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={left ? t("scrollLeft") : t("scrollRight")}
        className="bg-surface pointer-events-auto rounded-full"
        onClick={onClick}
      >
        {left ? <ChevronLeft /> : <ChevronRight />}
      </Button>
    </div>
  );
}

function CatalogError({ onRetry }: { onRetry?: () => void }) {
  const t = useTranslations("PermissionCatalog");
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-muted-foreground text-sm">
        {t("loadFailed")}
      </p>
      {onRetry && (
        <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
          {t("tryAgain")}
        </Button>
      )}
    </div>
  );
}

/** The nine categories the engine's catalogue uses are translated; any other is shown as sent. */
function categoryLabel(
  category: string,
  t: ReturnType<typeof useTranslations<"PermissionCatalog">>,
): string {
  if (category === "All") return t("all");
  const index = CATEGORY_ORDER.indexOf(category as (typeof CATEGORY_ORDER)[number]);
  return index === -1 ? category : t(`categories.${index}` as `categories.0`);
}

function scrollCategories(scroller: HTMLDivElement | null, direction: -1 | 1) {
  if (!scroller) return;
  scroller.scrollBy({
    left: direction * Math.max(240, scroller.clientWidth * 0.75),
    behavior: "smooth",
  });
}

function selectCategory(
  category: string,
  event: ReactMouseEvent<HTMLButtonElement>,
  onSelect: (category: string) => void,
) {
  onSelect(category);
  event.currentTarget.scrollIntoView({
    behavior: "smooth",
    block: "nearest",
    inline: "center",
  });
}

function compareCategories(a: string, b: string): number {
  const aIndex = CATEGORY_ORDER.indexOf(a as (typeof CATEGORY_ORDER)[number]);
  const bIndex = CATEGORY_ORDER.indexOf(b as (typeof CATEGORY_ORDER)[number]);
  if (aIndex === -1 && bIndex === -1) return a.localeCompare(b, "en-US");
  if (aIndex === -1) return 1;
  if (bIndex === -1) return -1;
  return aIndex - bIndex;
}
