import type { AuthoringResourceDiagnostic } from "@apeyron-engineering/shared-types";

/** A key a page claims among capture's rows: `token` names it in its namespace, `held` when a stored row holds it. */
export interface PageKeyClaim {
  token: string;
  key: string;
  held: boolean;
}

/** How a kind of page reports a clash: a key a stored row holds, and a key another page claims too. */
export interface PageClashes {
  conflict: { code: string; message: (key: string) => string };
  duplicate: { code: string; message: (key: string) => string };
}

/**
 * The one admission rule of the pages capture projects into rows — NPC pages (Sprint 154b) and place
 * pages (Sprint 155b) — shared by capture, the save's integrity check and the readers: a page any of
 * whose claims a stored row holds, or another page claims too, is left out whole, each clash
 * reported on it once per key; the other pages are untouched.
 */
export function admitPages<T extends { page: { pageId: string }; claims: readonly PageKeyClaim[] }>(
  candidates: readonly T[],
  clashes: PageClashes,
): { admitted: T[]; diagnostics: AuthoringResourceDiagnostic[] } {
  const pagesUsing = new Map<string, number>();
  for (const { claims } of candidates)
    for (const token of new Set(claims.map((entry) => entry.token)))
      pagesUsing.set(token, (pagesUsing.get(token) ?? 0) + 1);
  const admitted: T[] = [];
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const candidate of candidates) {
    const { pageId } = candidate.page;
    const report = ({ code, message }: PageClashes["conflict"], clashing: readonly PageKeyClaim[]) => {
      for (const key of new Set(clashing.map((entry) => entry.key)))
        diagnostics.push({ code, path: `pages.${pageId}`, message: message(key), details: { pageId, key } });
    };
    const held = candidate.claims.filter((entry) => entry.held);
    const shared = candidate.claims.filter((entry) => pagesUsing.get(entry.token)! > 1);
    report(clashes.conflict, held);
    report(clashes.duplicate, shared);
    if (!held.length && !shared.length) admitted.push(candidate);
  }
  return { admitted, diagnostics };
}
