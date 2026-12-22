import { engineUrl } from "@/lib/api-transport";

const ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

export function storeAssetUrl(address: string): string {
  return ABSOLUTE.test(address) ? address : engineUrl(address);
}
