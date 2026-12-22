"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../utils";

export interface NumberSubtleProps {
  value: number | null | undefined;
  /** Text of the value. Digits are diffed on this string, so it also sets what counts as a digit. */
  format?: (n: number) => string;
  fallback?: string;
  className?: string;
}

interface Settled {
  value: number | null;
  text: string | null;
  change: { prev: string | null; dir: 1 | -1; id: number } | null;
}

const defaultFormat = (n: number) => n.toLocaleString("en-US");

export function NumberSubtle({
  value,
  format = defaultFormat,
  fallback = "—",
  className,
}: Readonly<NumberSubtleProps>) {
  const next = value ?? null;
  const text = next === null ? null : format(next);
  const [settled, setSettled] = useState<Settled>({ value: next, text, change: null });

  let state = settled;
  if (settled.text !== text) {
    const { text: prevText, value: prevValue } = settled;
    state = {
      value: next,
      text,
      change:
        prevText !== null && text !== null && prevValue !== null && next !== null
          ? { prev: prevText, dir: next >= prevValue ? 1 : -1, id: (settled.change?.id ?? 0) + 1 }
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
