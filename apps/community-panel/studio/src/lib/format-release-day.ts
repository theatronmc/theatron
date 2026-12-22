import type { FormatLocale } from "@apeyron-engineering/shared-types";
/** A release's publication day for people in the interface language, `9/22/2026` or `22/9/2026`. */
/** @public */
export const formatReleaseDay = (value: string, locale: FormatLocale) => new Date(value).toLocaleDateString(locale);
