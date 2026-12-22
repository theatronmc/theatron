"use client";

import { useState } from "react";
import { cn } from "../utils";

export interface NumberPopProps {
  value: number | null | undefined;
  /** Text of the value. Digits are diffed on this string, so it also sets what counts as a digit. */
  format?: (n: number) => string;
  /** Rendered, static, when there is no number. */
  fallback?: string;
  className?: string;
}

interface Settled {
  text: string | null;
  /** The change being shown; null for a static render. */
  change: { prev: string; id: number } | null;
}

const defaultFormat = (n: number) => n.toLocaleString("en-US");
const isDigit = (ch: string | undefined) => ch !== undefined && /\d/.test(ch);

/**
 * A number whose change is an event worth noticing: a streak, coins claimed, a reward. Each changed
 * digit swaps on a 3D drum — the old one leaves upward, the new one rises, pulls back and springs
 * into place past 100% — and the last two stagger. Leading characters the old and new number share
 * stay still. The first render is static, and so is a value appearing or disappearing. Use
 * `NumberSubtle` for numbers that update every few seconds.
 *
 * The visual digit nodes are `aria-hidden`; one `sr-only` span carries the full value.
 */
export function NumberPop({ value, format = defaultFormat, fallback = "—", className }: NumberPopProps) {
  const text = value === null || value === undefined ? null : format(value);
  const [settled, setSettled] = useState<Settled>({ text, change: null });

  let state = settled;
  if (settled.text !== text) {
    state = {
      text,
      change: settled.text !== null && text !== null ? { prev: settled.text, id: (settled.change?.id ?? 0) + 1 } : null,
    };
    setSettled(state);
  }

  if (text === null) return <span className={cn("t-digit-group", className)}>{fallback}</span>;

  const { change } = state;
  let same = 0;
  if (change) {
    while (same < change.prev.length && same < text.length && change.prev[same] === text[same]) same++;
  }

  const digits = [...text].map((ch, i) => {
    if (!change || i < same || !isDigit(ch)) {
      return (
        <span key={`s${i}`} className="t-digit" data-same={change ? "" : undefined}>
          {ch}
        </span>
      );
    }
    const fromEnd = text.length - 1 - i;
    const old = change.prev[change.prev.length - (text.length - i)];
    return (
      <span
        key={`${change.id}:${i}`}
        className="t-digit-slot"
        data-stagger={fromEnd === 1 ? "1" : fromEnd === 0 ? "2" : undefined}
      >
        {isDigit(old) && (
          <span className="t-digit-old" aria-hidden="true">
            {old}
          </span>
        )}
        <span className="t-digit">{ch}</span>
      </span>
    );
  });

  return (
    <span className={cn("t-digit-group", change && "is-animating", className)}>
      <span className="sr-only">{text}</span>
      <span className="t-digit-visual" aria-hidden="true">
        {digits}
      </span>
    </span>
  );
}
