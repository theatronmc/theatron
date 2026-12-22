import { isRecord, type ExternalItemDialect } from "./external-item-source";

/**
 * Structural dialect detection, never by file name. Nexo and Oraxen share a family; the keys that
 * tell them apart are Oraxen's generated-model trio (`Pack.generate_model`, `Pack.textures`,
 * `Pack.parent_model`) and integer `custom_model_data`, versus Nexo's pre-made `Pack.model` and its
 * `pack/external_packs` layout. A file with neither signal is read as Nexo, the newer of the two.
 */
export function detectExternalItemDialect(
  parsed: unknown,
  bundlePaths: Iterable<string> = [],
): ExternalItemDialect | null {
  if (!isRecord(parsed)) return null;
  const items = Object.values(parsed).filter(isRecord);
  if (!items.length) return null;
  const family = items.some((item) =>
    ["itemname", "displayname", "material", "Pack", "Mechanics", "Components"].some((key) => key in item),
  );
  if (!family) return null;
  let oraxen = 0;
  let nexo = 0;
  for (const item of items) {
    const pack = isRecord(item.Pack) ? item.Pack : {};
    if ("generate_model" in pack || "parent_model" in pack || Array.isArray(pack.textures)) oraxen += 2;
    if (typeof pack.custom_model_data === "number") oraxen += 1;
    if (typeof pack.model === "string" && !("generate_model" in pack)) nexo += 1;
    if ("displayname" in item && !("itemname" in item)) oraxen += 1;
    if ("itemname" in item) nexo += 1;
  }
  for (const path of bundlePaths) {
    if (path.startsWith("pack/external_packs/")) nexo += 2;
    if (path.startsWith("pack/textures/") || path.startsWith("pack/models/")) oraxen += 2;
  }
  return oraxen > nexo ? "oraxen" : "nexo";
}
