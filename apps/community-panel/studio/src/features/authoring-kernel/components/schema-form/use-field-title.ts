import { useTranslations } from "next-intl";
import { knownFieldLabel, type FieldModel } from "./model";

export function useFieldTitle(field: FieldModel): string {
  const t = useTranslations("SchemaForm");
  const catalogKey = `fieldLabels.${field.key.toLowerCase()}`;
  return knownFieldLabel(field.key) === field.title && t.has(catalogKey as never)
    ? t(catalogKey as never)
    : field.title;
}
