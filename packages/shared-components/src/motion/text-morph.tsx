"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

/** The letters both texts share at the start and at the end. */
function sharedAffixes(prev: string, next: string) {
  let start = 0;
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
  let end = 0;
  while (
    end < prev.length - start &&
    end < next.length - start &&
    prev[prev.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  return { start, end };
}

/**
 * A short label that changes in place when the old and new text share letters at the start or the
 * end ("Save" to "Saving…", "Copy code" to "Copied"): the shared letters stay put, only the part
 * that differs cross-blurs, and its width eases so the button around it grows or shrinks smoothly.
 * When the two texts share nothing use `TextSwap`. The first render never animates.
 */
export function TextMorph({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text);
  const swapRef = useRef<HTMLSpanElement>(null);
  const oldRef = useRef<HTMLSpanElement>(null);
  const newRef = useRef<HTMLSpanElement>(null);
  const changed = text !== shown;

  // Pin the changing part to the old middle's width, reflow, then add .is-morphing and set the new
  // middle's width: old blurs out, new blurs in, the width eases.
  useLayoutEffect(() => {
    const swap = swapRef.current;
    const out = oldRef.current;
    const inn = newRef.current;
    if (!changed || !swap || !out || !inn) return;

    const from = swap.style.width ? swap.getBoundingClientRect().width : out.getBoundingClientRect().width;
    const to = inn.getBoundingClientRect().width;
    swap.classList.remove("is-morphing");
    swap.style.width = `${from}px`;
    swap.getBoundingClientRect();
    swap.classList.add("is-morphing");
    swap.style.width = `${to}px`;

    const id = setTimeout(
      () => setShown(text),
      Math.max(motionMs("--text-morph-dur", 180), motionMs("--text-morph-resize-dur", 240)) + 40,
    );
    return () => clearTimeout(id);
  }, [changed, text]);

  if (!changed) return <span className={cn("t-morph", className)}>{text}</span>;

  const { start, end } = sharedAffixes(shown, text);
  return (
    <span className={cn("t-morph", className)}>
      {text.slice(0, start)}
      <span ref={swapRef} className="t-morph-swap">
        <span ref={oldRef} className="t-morph-old" aria-hidden>
          {shown.slice(start, shown.length - end)}
        </span>
        <span ref={newRef} className="t-morph-new">
          {text.slice(start, text.length - end)}
        </span>
      </span>
      {text.slice(text.length - end)}
    </span>
  );
}
