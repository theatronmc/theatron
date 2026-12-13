import { useMemo } from "react";
import { useTranslations } from "next-intl";

export function useNpcSheetTerms() {
  const t = useTranslations("NpcSheetTerms");
  return useMemo(() => {
    const named = (group: string) => (key: string) =>
      t.has(`${group}.${key}` as never) ? t(`${group}.${key}` as never) : key;
    return {
      t,
      movement: named("movement"),
      speed: named("speed"),
      character: named("character"),
    };
  }, [t]);
}
