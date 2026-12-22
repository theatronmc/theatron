import type { AttentionList } from "@apeyron-engineering/shared-types";
import type { CountComparison } from "./platform-overview.types.ts";

/** Attention lists are a to-do surface, not a report: each names at most this many, with the real total beside it. */
export const ATTENTION_LIMIT = 20;

export type AggregateRow = Record<string, string | number | null>;

export function count(value: unknown): number {
  return Number(value ?? 0);
}

export function comparison(current: number, previous: number): CountComparison {
  return {
    current,
    previous,
    percentage: previous === 0 ? null : ((current - previous) / previous) * 100,
  };
}

export function attentionList<T>(rows: AggregateRow[], item: (row: AggregateRow) => T): AttentionList<T> {
  return { total: count(rows[0]?.total), items: rows.map(item) };
}
