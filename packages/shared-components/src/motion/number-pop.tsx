"use client";

import { useState } from "react";
import { cn } from "../utils";

export interface NumberPopProps {
  value: number | null | undefined;
  /** Text of the value. Digits are diffed on this string, so it also sets what counts as a digit. */
  format?: (n: number) => string;
  fallback?: string;
  className?: string;
}

interface Settled {
  text: string | null;
  change: { prev: string; id: number } | null;
}

const defaultFormat = (n: number) => n.toLocaleString("en-US");
const DIGIT_STAGGER: Record<number, string> = { 1: "1", 0: "2" };
const isDigit = (ch: string | undefined) => ch !== undefined && /\d/.test(ch);

/** The visual digit nodes are `aria-hidden`; one `sr-only` span carries the full value. */
export function NumberPop({ value, format = defaultFormat, fallback = "—", className }: Readonly<NumberPopProps>) {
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
      <span key={`${change.id}:${i}`} className="t-digit-slot" data-stagger={DIGIT_STAGGER[fromEnd]}>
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
