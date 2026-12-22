"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";

export interface SlidingIndicatorOptions {
  /** Selector, inside the list, of the active item. Radix tabs and toggle groups write `data-state="active"`. */
  activeSelector?: string;
  /** Values that move or resize the active item without flipping its state (labels, counts, a tab appearing). */
  deps?: readonly unknown[];
}

const OBSERVED_ATTRIBUTES = ["data-state", "aria-selected", "aria-checked"];

/**
 * Slides an indicator under the active item of a segmented control or tab list. Put an
 * absolutely-positioned `.t-tabs-pill` (see `sliding-indicator.css`) inside the `position: relative`
 * list, give it `ref={indicatorRef}` and `style={style}`, and the hook writes its `transform`
 * (x and y), `width` and `height` from the active item's offsets, so it works for a vertical list
 * too. CSS owns the tween.
 *
 * The first paint, a resize and an item resizing are written WITHOUT a transition (suspended,
 * reflowed, restored), so the indicator snaps to place instead of growing in from the origin. A
 * change of the active item (an attribute flip on any descendant, or `deps`) animates. The
 * indicator stays invisible until it has measured an active item.
 */
export function useSlidingIndicator<I extends HTMLElement = HTMLElement>(
  listRef: RefObject<HTMLElement | null>,
  { activeSelector = '[data-state="active"]', deps = [] }: SlidingIndicatorOptions = {},
): { indicatorRef: RefObject<I | null>; style: CSSProperties } {
  const indicatorRef = useRef<I | null>(null);
  const placed = useRef(false);
  const resizes = useRef<ResizeObserver | null>(null);
  const observedItem = useRef<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);

  const measure = useCallback(
    (animate: boolean) => {
      const list = listRef.current;
      const indicator = indicatorRef.current;
      if (!list || !indicator) return;
      const active = list.querySelector<HTMLElement>(activeSelector);
      if (!active) {
        placed.current = false;
        setReady(false);
        return;
      }
      // The active item resizing (a label, a font swap) re-measures too, not only the list.
      if (observedItem.current !== active) {
        if (observedItem.current) resizes.current?.unobserve(observedItem.current);
        resizes.current?.observe(active);
        observedItem.current = active;
      }
      const write = () => {
        indicator.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
        indicator.style.width = `${active.offsetWidth}px`;
        indicator.style.height = `${active.offsetHeight}px`;
      };
      if (animate && placed.current) {
        write();
      } else {
        const resting = indicator.style.transition;
        indicator.style.transition = "none";
        write();
        indicator.getBoundingClientRect();
        indicator.style.transition = resting;
      }
      placed.current = true;
      setReady(true);
    },
    [listRef, activeSelector],
  );

  useLayoutEffect(() => {
    measure(true);
  }, [measure, ...deps]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // A DOM shim (the bun tests' linkedom) may have neither observer: the indicator then only
    // moves with `deps`.
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => measure(true));
    mutations?.observe(list, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
      characterData: true,
    });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure(false));
    resizes.current = observer;
    observer?.observe(list);
    if (observedItem.current) observer?.observe(observedItem.current);
    return () => {
      mutations?.disconnect();
      observer?.disconnect();
      resizes.current = null;
    };
  }, [listRef, measure]);

  const style = useMemo<CSSProperties>(() => ({ opacity: ready ? 1 : 0 }), [ready]);
  return { indicatorRef, style };
}
