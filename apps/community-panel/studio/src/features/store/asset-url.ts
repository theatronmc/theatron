import { engineUrl } from "@/lib/api-transport";

const ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/** A store address as an image source: an absolute URL as given, a path on the engine's API origin. */
export function storeAssetUrl(address: string): string {
  return ABSOLUTE.test(address) ? address : engineUrl(address);
}
