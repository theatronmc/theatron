"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

type SwapKey = string | number | undefined;

/** Tracks which key is on screen, so a key change can keep showing the previous value while it leaves. */
function useSettledValue(key: SwapKey, value: ReactNode) {
  const [settledKey, setSettledKey] = useState(key);
  const lastValue = useRef(value);
  const changed = key !== settledKey;

  useEffect(() => {
    if (!changed) lastValue.current = value;
  });

  return { changed, previous: lastValue.current, settle: () => setSettledKey(key) };
}

function SwapVariant({ value, swapKey, className }: { value: ReactNode; swapKey: SwapKey; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [entering, setEntering] = useState(false);
  const { changed, previous, settle } = useSettledValue(swapKey, value);

  // 1. .is-exit: the old text leaves up with blur. 2. after the duration, the new text is placed
  // below with .is-enter-start (no transition). 3. reflow, drop it, and the text rises to rest.
  useEffect(() => {
    if (!changed) return;
    const id = setTimeout(
      () => {
        setEntering(true);
        settle();
      },
      motionMs("--text-swap-dur", 150),
    );
    return () => clearTimeout(id);
  }, [changed, swapKey]);

  useLayoutEffect(() => {
    if (!entering) return;
    ref.current?.getBoundingClientRect();
    setEntering(false);
  }, [entering]);

  return (
    <span ref={ref} className={cn("t-text-swap", changed && "is-exit", entering && "is-enter-start", className)}>
      {changed ? previous : value}
    </span>
  );
}

/** Whether any of the nodes would wrap onto a second line at the width the page gives them. */
function wrapsOntoSeveralLines(...nodes: HTMLElement[]) {
  if (typeof document === "undefined" || typeof document.createRange !== "function") return false;
  const range = document.createRange();
  // A DOM shim (the bun tests' linkedom) has ranges without geometry: nothing to measure.
  if (typeof range.getClientRects !== "function") return false;
  return nodes.some((node) => {
    const previous = node.style.whiteSpace;
    node.style.whiteSpace = "normal";
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects());
    node.style.whiteSpace = previous;
    if (rects.length < 2) return false;
    const firstBottom = Math.min(...rects.map((rect) => rect.bottom));
    return rects.some((rect) => rect.top >= firstBottom - 1);
  });
}

function SoftVariant({ value, swapKey, className }: { value: ReactNode; swapKey: SwapKey; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const oldRef = useRef<HTMLSpanElement>(null);
  const newRef = useRef<HTMLSpanElement>(null);
  const { changed, previous, settle } = useSettledValue(swapKey, value);

  // Pin the width to the old text, reflow, then add .is-swapping and set the new width: the old text
  // blurs out while the new one blurs in, and the width eases so the neighbours glide.
  useLayoutEffect(() => {
    const el = ref.current;
    const out = oldRef.current;
    const inn = newRef.current;
    if (!changed || !el || !out || !inn) return;

    // Several lines: no width pin and no `pre`, a plain cross-fade in normal flow.
    if (wrapsOntoSeveralLines(out, inn)) {
      el.classList.add("is-multiline");
      el.classList.remove("is-swapping");
      el.getBoundingClientRect();
      el.classList.add("is-swapping");
      const id = setTimeout(settle, motionMs("--text-soft-dur", 200) + 40);
      return () => clearTimeout(id);
    }

    const from = el.style.width ? el.getBoundingClientRect().width : out.getBoundingClientRect().width;
    const to = inn.getBoundingClientRect().width;
    el.classList.remove("is-swapping");
    el.style.width = `${from}px`;
    el.getBoundingClientRect();
    el.classList.add("is-swapping");
    el.style.width = `${to}px`;

    const id = setTimeout(
      settle,
      Math.max(motionMs("--text-soft-dur", 200), motionMs("--text-soft-resize-dur", 240)) + 40,
    );
    return () => clearTimeout(id);
  }, [changed, swapKey]);

  useLayoutEffect(() => {
    if (changed) return;
    ref.current?.classList.remove("is-swapping", "is-multiline");
    ref.current?.style.removeProperty("width");
  }, [changed]);

  return (
    <span ref={ref} className={cn("t-text-soft", className)}>
      {changed ? (
        <>
          <span ref={oldRef} className="t-text-soft-old" aria-hidden>
            {previous}
          </span>
          <span ref={newRef} className="t-text-soft-new">
            {value}
          </span>
        </>
      ) : (
        value
      )}
    </span>
  );
}

/**
 * Changes a value in place when `swapKey` changes (default: the value itself, when it is a string
 * or number); the first render never animates.
 *
 * `variant="swap"` is a status step ("Processing" to "Done"): the old text exits up with blur, the
 * new one rises in. `variant="soft"` is a data refresh (a total, a price, a unit): old and new
 * cross-blur in place with no movement while the width eases, so a whole panel of values can change
 * at once. Right-aligned values set `--text-soft-align: end`. When the two texts share letters use
 * `TextMorph`.
 */
export function TextSwap({
  value,
  swapKey,
  variant = "swap",
  className,
}: {
  value: ReactNode;
  swapKey?: string | number;
  variant?: "swap" | "soft";
  className?: string;
}) {
  const key = swapKey ?? (typeof value === "string" || typeof value === "number" ? value : undefined);
  const Variant = variant === "soft" ? SoftVariant : SwapVariant;
  return <Variant value={value} swapKey={key} className={className} />;
}
