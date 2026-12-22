export function pageWindow(current: number, total: number): Array<number | "…"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const start = Math.max(2, Math.min(current - 1, total - 4));
  const end = Math.min(total - 1, Math.max(current + 1, 5));
  const pages: Array<number | "…"> = [1];
  if (start > 3) pages.push("…");
  else if (start === 3) pages.push(2);
  for (let page = start; page <= end; page++) pages.push(page);
  if (end < total - 2) pages.push("…");
  else if (end === total - 2) pages.push(total - 1);
  pages.push(total);
  return pages;
}
