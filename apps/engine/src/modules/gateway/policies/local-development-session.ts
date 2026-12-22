import { LOCAL_DEVELOPMENT_CAPABILITY } from "@apeyron-engineering/shared-types";
import { isDevelopment } from "engine/shared/environment/runtime.ts";

interface LocalDevelopmentSessionInput {
  nodeEnv: string | undefined;
  directPeerAddress: string | null;
  runtimeCapabilities: Iterable<string>;
}

export function authorizeLocalDevelopmentSession(input: LocalDevelopmentSessionInput): boolean {
  return (
    input.nodeEnv === "development" &&
    isLoopbackAddress(input.directPeerAddress) &&
    new Set(input.runtimeCapabilities).has(LOCAL_DEVELOPMENT_CAPABILITY)
  );
}

export function isLocalDevelopmentSession(runtimeCapabilities: Iterable<string>): boolean {
  return isDevelopment() && new Set(runtimeCapabilities).has(LOCAL_DEVELOPMENT_CAPABILITY);
}

function isLoopbackAddress(address: string | null): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase().split("%", 1)[0] ?? "";
  return normalized === "::1" || normalized.startsWith("127.") || normalized.startsWith("::ffff:127.");
}
