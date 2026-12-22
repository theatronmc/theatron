import { externalItemsOf, type ExternalItemSource } from "../external-item-source";

export function parseNexoItems(parsed: unknown): ExternalItemSource[] {
  return externalItemsOf(parsed, "nexo");
}
