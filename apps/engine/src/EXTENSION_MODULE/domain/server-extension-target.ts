import { ConflictException } from "@nestjs/common";
import { EXTENSION_RUNTIME_ABI_BASELINE } from "@apeyron-engineering/shared-types/extensions";

type ServerTargetFacts = {
  pluginTarget?: string | null;
  minecraftVersion?: string | null;
  declaredMinecraftVersion?: string | null;
};

/** The target a server's extensions resolve for: what its plugin reported, else its Minecraft version's; null when unknown. */
export function knownServerExtensionTarget(server: ServerTargetFacts): string | null {
  const version = server.minecraftVersion ?? server.declaredMinecraftVersion;
  return server.pluginTarget ?? (version ? `paper-${version}` : null);
}

export function serverExtensionTarget(server: ServerTargetFacts): string {
  const target = knownServerExtensionTarget(server);
  if (!target)
    throw new ConflictException("Link the server or declare its Minecraft version before requesting extensions");
  return target;
}

/** The extension runtime ABI the server's plugin loads jars for; a plugin that never reported one is the baseline. */
export function serverExtensionRuntimeAbi(server: { extensionRuntimeAbi?: number | null }): number {
  return server.extensionRuntimeAbi ?? EXTENSION_RUNTIME_ABI_BASELINE;
}
