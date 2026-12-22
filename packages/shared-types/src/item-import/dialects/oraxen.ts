import { externalItemsOf, type ExternalItemSource } from "../external-item-source";

export function parseOraxenItems(parsed: unknown): ExternalItemSource[] {
  return externalItemsOf(parsed, "oraxen");
}
