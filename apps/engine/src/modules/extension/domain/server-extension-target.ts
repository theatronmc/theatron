import { ConflictException } from "@nestjs/common";
import { EXTENSION_RUNTIME_ABI_BASELINE } from "@apeyron-engineering/shared-types/extensions";

type ServerTargetFacts = {
  pluginTarget?: string | null;
  minecraftVersion?: string | null;
  declaredMinecraftVersion?: string | null;
};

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

export function serverExtensionRuntimeAbi(server: { extensionRuntimeAbi?: number | null }): number {
  return server.extensionRuntimeAbi ?? EXTENSION_RUNTIME_ABI_BASELINE;
}
