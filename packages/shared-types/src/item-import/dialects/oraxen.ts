import { externalItemsOf, type ExternalItemSource } from "../external-item-source";

/**
 * Oraxen keys (`items/*.yml`): `displayname`, `material`, `Pack.generate_model` + `Pack.textures[]`
 * + `Pack.parent_model` (the pack generates the model) or `Pack.model`, an integer
 * `Pack.custom_model_data`. 1.x ships `pack/textures/**` and `pack/models/**` under the implicit
 * `minecraft` namespace; 2.x `pack/assets/<ns>/…`. Both layouts resolve through the bundle index.
 */
export function parseOraxenItems(parsed: unknown): ExternalItemSource[] {
  return externalItemsOf(parsed, "oraxen");
}
