import { useCallback, useEffect, useRef, useState } from "react";
import type { LegendCategory, LegendItem, TargetRef } from "./legend-model";

function sameRef(a: TargetRef, b: TargetRef): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "marker" && b.kind === "marker") return a.id === b.id;
  if (a.kind === "zone" && b.kind === "zone") return a.id === b.id;
  if (a.kind === "player" && b.kind === "player") return a.key === b.key;
  if (a.kind === "liveNpc" && b.kind === "liveNpc") return a.key === b.key;
  return false;
}

type PlayName = "hover" | "click" | "open" | "close" | "error";

interface Args {
  categories: LegendCategory[];
  onTarget: (item: LegendItem | null) => void;
  onCommit: (item: LegendItem | null) => void;
  onEscape: () => void;
  play: (name: PlayName) => void;
  /** Aim the map at the first available item on load. Defaults to true. */
  autoTargetOnInit?: boolean;
}

export interface LegendPill {
  id: string;
  item: LegendItem | null;
  index: number;
  count: number;
  active: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  empty: boolean;
}

export interface LegendNav {
  pills: LegendPill[];
  activeCategoryId: string | null;
  handleKeyDown: (e: React.KeyboardEvent) => void;
  selectCategory: (id: string) => void;
  stepItem: (dir: 1 | -1) => void;
  commit: () => void;
  /** Update the cursor from map selection without moving the camera. */
  syncActive: (ref: TargetRef | null) => void;
}

export function useLegendNav({
  categories,
  onTarget,
  onCommit,
  onEscape,
  play,
  autoTargetOnInit = true,
}: Args): LegendNav {
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [itemIdByCategory, setItemIdByCategory] = useState<Record<string, string | null>>({});

  const nonEmpty = categories.filter((c) => c.items.length > 0);

  const effectiveActiveId =
    activeCategoryId && nonEmpty.some((c) => c.id === activeCategoryId) ? activeCategoryId : (nonEmpty[0]?.id ?? null);

  const indexIn = useCallback(
    (cat: LegendCategory): number => {
      const remembered = itemIdByCategory[cat.id];
      const found = cat.items.findIndex((i) => i.id === remembered);
      return found >= 0 ? found : 0;
    },
    [itemIdByCategory],
  );

  const pills: LegendPill[] = categories.map((cat) => {
    const count = cat.items.length;
    const index = count > 0 ? indexIn(cat) : -1;
    return {
      id: cat.id,
      item: index >= 0 ? (cat.items[index] ?? null) : null,
      index,
      count,
      active: count > 0 && cat.id === effectiveActiveId,
      hasPrev: index > 0,
      hasNext: index >= 0 && index < count - 1,
      empty: count === 0,
    };
  });

  const activeCategory = nonEmpty.find((c) => c.id === effectiveActiveId) ?? null;
  const activeIndex = activeCategory ? indexIn(activeCategory) : -1;
  const activeItem = activeCategory ? (activeCategory.items[activeIndex] ?? null) : null;

  const remember = useCallback((catId: string, itemId: string | null) => {
    setItemIdByCategory((s) => (s[catId] === itemId ? s : { ...s, [catId]: itemId }));
  }, []);

  const moveCategory = useCallback(
    (dir: 1 | -1) => {
      if (nonEmpty.length === 0 || !activeCategory) return;
      const from = nonEmpty.findIndex((c) => c.id === activeCategory.id);
      const cat = nonEmpty[(from + dir + nonEmpty.length) % nonEmpty.length];
      if (!cat) return;
      const remembered = itemIdByCategory[cat.id];
      const idx = Math.max(
        0,
        cat.items.findIndex((i) => i.id === remembered),
      );
      const item = cat.items[idx] ?? null;
      setActiveCategoryId(cat.id);
      remember(cat.id, item?.id ?? null);
      onTarget(item);
      play("hover");
    },
    [nonEmpty, activeCategory, itemIdByCategory, onTarget, play, remember],
  );

  const stepItem = useCallback(
    (dir: 1 | -1) => {
      if (!activeCategory) return;
      const items = activeCategory.items;
      const next = activeIndex + dir;
      if (next < 0 || next >= items.length) return;
      const item = items[next];
      if (!item) return;
      remember(activeCategory.id, item.id);
      onTarget(item);
      play("hover");
    },
    [activeCategory, activeIndex, onTarget, play, remember],
  );

  const selectCategory = useCallback(
    (id: string) => {
      const cat = nonEmpty.find((c) => c.id === id);
      if (!cat) return;
      const remembered = itemIdByCategory[cat.id];
      const idx = Math.max(
        0,
        cat.items.findIndex((i) => i.id === remembered),
      );
      const item = cat.items[idx] ?? null;
      setActiveCategoryId(cat.id);
      remember(cat.id, item?.id ?? null);
      onTarget(item);
      play("hover");
    },
    [nonEmpty, itemIdByCategory, onTarget, play, remember],
  );

  const commit = useCallback(() => {
    if (!activeItem) return;
    onCommit(activeItem);
    play("click");
  }, [activeItem, onCommit, play]);

  const syncActive = useCallback(
    (ref: TargetRef | null) => {
      if (!ref) return;
      for (const cat of categories) {
        const item = cat.items.find((i) => sameRef(i.ref, ref));
        if (item) {
          setActiveCategoryId(cat.id);
          remember(cat.id, item.id);
          return;
        }
      }
    },
    [categories, remember],
  );

  const escape = useCallback(() => {
    onEscape();
    play("close");
  }, [onEscape, play]);

  const didInit = useRef(false);
  useEffect(() => {
    if (didInit.current) return;
    const first = categories.find((c) => c.items.length > 0);
    const firstItem = first?.items[0];
    if (!first || !firstItem) return;
    didInit.current = true;
    setActiveCategoryId(first.id);
    remember(first.id, firstItem.id);
    if (autoTargetOnInit) onTarget(firstItem);
  }, [categories, onTarget, remember, autoTargetOnInit]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      switch (e.key) {
        case "ArrowUp":
          e.preventDefault();
          moveCategory(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          moveCategory(1);
          break;
        case "ArrowLeft":
          e.preventDefault();
          stepItem(-1);
          break;
        case "ArrowRight":
          e.preventDefault();
          stepItem(1);
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          commit();
          break;
        case "Escape":
          e.preventDefault();
          escape();
          break;
        default:
          break;
      }
    },
    [moveCategory, stepItem, commit, escape],
  );

  return {
    pills,
    activeCategoryId: effectiveActiveId,
    handleKeyDown,
    selectCategory,
    stepItem,
    commit,
    syncActive,
  };
}
