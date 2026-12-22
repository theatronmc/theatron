import type { FormatLocale } from "@apeyron-engineering/shared-types";
export function formatSize(bytes: number, locale: FormatLocale): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }).format(mb)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
