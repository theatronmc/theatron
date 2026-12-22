import { extensionStandardSchema } from "./standard-schema";

export interface ExtensionContractPin {
  id: string;
  version: string;
}
const grammar = extensionStandardSchema.$defs.manifest.properties.modules.items.properties;
const id = new RegExp(grammar.id.pattern);
const version = new RegExp(grammar.version.pattern);

/** Exact public contract pins, shared by module release metadata and extension installation. */
export function validExtensionContractPins(input: unknown): input is ExtensionContractPin[] {
  if (!Array.isArray(input) || input.length > 128) return false;
  const ids = new Set<string>();
  return input.every((pin) => {
    if (
      !pin ||
      typeof pin !== "object" ||
      Array.isArray(pin) ||
      Object.keys(pin).length !== 2 ||
      !Object.hasOwn(pin, "id") ||
      !Object.hasOwn(pin, "version") ||
      typeof pin.id !== "string" ||
      typeof pin.version !== "string" ||
      pin.id.length > grammar.id.maxLength ||
      pin.version.length > grammar.version.maxLength ||
      !id.test(pin.id) ||
      !version.test(pin.version) ||
      ids.has(pin.id)
    )
      return false;
    ids.add(pin.id);
    return true;
  });
}
