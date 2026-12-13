import { useLocale } from "next-intl";
import { interfaceLanguageFormatLocale, type FormatLocale } from "@apeyron-engineering/shared-types";

export function useFormatLocale(): FormatLocale {
  return interfaceLanguageFormatLocale(useLocale());
}
