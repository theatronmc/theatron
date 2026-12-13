export type LivePlayerNavigationIntent = "filter" | "normalize" | "paginate";

export function livePlayerNavigation(
  pathname: string,
  search: string,
  page: number,
  intent: LivePlayerNavigationIntent,
): { href: string; method: "push" | "replace" } {
  const query = new URLSearchParams();
  if (search) query.set("search", search);
  if (page > 1) query.set("page", String(page));
  const suffix = query.toString();

  return {
    href: suffix ? `${pathname}?${suffix}` : pathname,
    method: intent === "paginate" ? "push" : "replace",
  };
}
