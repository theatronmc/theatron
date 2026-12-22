"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../utils";

export interface NumberSubtleProps {
  value: number | null | undefined;
  /** Text of the value. Digits are diffed on this string, so it also sets what counts as a digit. */
  format?: (n: number) => string;
  /** Rendered, static, when there is no number. */
  fallback?: string;
  className?: string;
}

interface Settled {
  value: number | null;
  text: string | null;
  /** The change between two numbers being shown; null for a static render. */
  change: { prev: string | null; dir: 1 | -1; id: number } | null;
}

const defaultFormat = (n: number) => n.toLocaleString("en-US");

/**
 * For live statistics. Changed digits cross-fade in place, rising when the value goes up
 * and falling when it goes down. The first render is static, and so is a value appearing or
 * disappearing; only a change between two numbers animates. Use `NumberPop` when the change is an
 * event worth noticing.
 *
 * The visual digit nodes are `aria-hidden`; one `sr-only` span carries the full value.
 */
export function NumberSubtle({ value, format = defaultFormat, fallback = "—", className }: NumberSubtleProps) {
  const next = value ?? null;
  const text = next === null ? null : format(next);
  const [settled, setSettled] = useState<Settled>({ value: next, text, change: null });

  let state = settled;
  if (settled.text !== text) {
    const animate = settled.text !== null && text !== null && settled.value !== null && next !== null;
    state = {
      value: next,
      text,
      change: animate
        ? { prev: settled.text, dir: next >= settled.value! ? 1 : -1, id: (settled.change?.id ?? 0) + 1 }
        : null,
    };
    setSettled(state);
  }

  if (text === null) return <span className={cn("t-subtle-number", className)}>{fallback}</span>;

  const { change } = state;
  const prev = change?.prev ?? null;
  const sameLength = prev !== null && prev.length === text.length;
  const parts: ReactNode[] = [];
  for (const [i, ch] of [...text].entries()) {
    if (!change || (sameLength && prev[i] === ch)) {
      parts.push(ch);
      continue;
    }
    parts.push(
      <span key={`${change.id}:${i}`} className="t-subtle-slot">
        {sameLength && (
          <span className="t-subtle-old" aria-hidden="true">
            {prev[i]}
          </span>
        )}
        <span className="t-subtle-new">{ch}</span>
      </span>,
    );
  }

  return (
    <span
      className={cn("t-subtle-number", change && "is-animating", className)}
      style={change ? ({ "--subtle-dir": change.dir } as CSSProperties) : undefined}
    >
      <span className="sr-only">{text}</span>
      <span className="t-subtle-digits" aria-hidden="true">
        {parts}
      </span>
    </span>
  );
}
