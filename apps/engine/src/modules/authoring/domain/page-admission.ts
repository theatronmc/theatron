import type { AuthoringResourceDiagnostic } from "@apeyron-engineering/shared-types";

export interface PageKeyClaim {
  token: string;
  key: string;
  held: boolean;
}

export interface PageClashes {
  conflict: { code: string; message: (key: string) => string };
  duplicate: { code: string; message: (key: string) => string };
}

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
    const shared = candidate.claims.filter((entry) => (pagesUsing.get(entry.token) ?? 0) > 1);
    report(clashes.conflict, held);
    report(clashes.duplicate, shared);
    if (!held.length && !shared.length) admitted.push(candidate);
  }
  return { admitted, diagnostics };
}
