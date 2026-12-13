import { externalItemsOf, type ExternalItemSource } from "../external-item-source";

/**
 * Nexo keys (`items/<ns>/*.yml`): `itemname`, `material`, `Pack.model` (a pre-made model by
 * namespaced path) and `Pack.custom_model_data` left empty, with the bundle under
 * `pack/external_packs/<name>/assets/<ns>/…` or `pack/assets/<ns>/…`. Variant states arrive as
 * `Pack.pulling_models` / `pulling_textures` and their siblings; `convert.ts` reads both dialects' keys.
 */
export function parseNexoItems(parsed: unknown): ExternalItemSource[] {
  return externalItemsOf(parsed, "nexo");
}
