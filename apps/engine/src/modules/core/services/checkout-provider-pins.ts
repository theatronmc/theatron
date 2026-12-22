import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ServiceUnavailableException } from "@nestjs/common";
import yaml from "js-yaml";
import { parseProviderManifest, type PluginDependency } from "@apeyron-engineering/shared-types";

/**
 * The checkout's provider manifest (ADR-0042), located from this source file rather than the
 * working directory: only a development Engine running from the checkout ever reads it.
 */
export const CHECKOUT_PROVIDER_MANIFEST = fileURLToPath(
  new URL("../../../../../plugin/dependencies.yml", import.meta.url),
);

/**
 * The provider pins an authorized local development session installs, straight from the checkout:
 * its kernel and modules are the checkout's own build, so the catalog has nothing to add. Read per
 * call, so an edited pin reaches the next link. `null` when the checkout pins nothing for
 * `minecraftVersion`; an unreadable or malformed manifest is a 503 naming the file.
 */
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
