import type { CSSProperties } from "react";

/**
 * `meta: { align: "right" }` on a column for a number (a price, a count, a total): header and
 * cells right-aligned, cells in tabular figures, so magnitudes line up down the column. Text
 * columns stay left.
 */
export function alignsRight(meta: object | undefined) {
  return (meta as { align?: string } | undefined)?.align === "right";
}

export function staggerStyle(enabled: boolean, index: number): CSSProperties | undefined {
  return enabled ? ({ "--stagger-index": index } as CSSProperties) : undefined;
}
