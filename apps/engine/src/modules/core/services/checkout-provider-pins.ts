import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ServiceUnavailableException } from "@nestjs/common";
import yaml from "js-yaml";
import { parseProviderManifest, type PluginDependency } from "@apeyron-engineering/shared-types";

export const CHECKOUT_PROVIDER_MANIFEST = fileURLToPath(
  new URL("../../../../../plugin/dependencies.yml", import.meta.url),
);

export function checkoutProviderPins(
  minecraftVersion: string,
  manifestPath = CHECKOUT_PROVIDER_MANIFEST,
): PluginDependency[] | null {
  let pins: Record<string, PluginDependency[]>;
  try {
    pins = parseProviderManifest(yaml.load(readFileSync(manifestPath, "utf8")), manifestPath);
  } catch (error) {
    throw new ServiceUnavailableException(
      `The provider manifest ${manifestPath} is unreadable: ${(error as Error).message}`,
    );
  }
  return pins[minecraftVersion] ?? null;
}
