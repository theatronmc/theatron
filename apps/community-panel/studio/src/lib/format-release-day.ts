import type { FormatLocale } from "@apeyron-engineering/shared-types";
/** @public */
export const formatReleaseDay = (value: string, locale: FormatLocale) => new Date(value).toLocaleDateString(locale);
