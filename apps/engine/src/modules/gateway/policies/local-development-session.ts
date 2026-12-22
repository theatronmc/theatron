import { LOCAL_DEVELOPMENT_CAPABILITY } from "@apeyron-engineering/shared-types";
import { isDevelopment } from "engine/shared/environment/runtime.ts";

interface LocalDevelopmentSessionInput {
  nodeEnv: string | undefined;
  directPeerAddress: string | null;
  runtimeCapabilities: Iterable<string>;
}

/**
 * Authorize the local plugin loop at the Engine boundary.
 *
 * The capability is only a request. It becomes authority when this Engine is explicitly
 * running in development and the TCP peer itself is loopback. Forwarded headers are excluded
 * deliberately: they are diagnostic input and can be forged by a client or rewritten by a proxy.
 */
export function authorizeLocalDevelopmentSession(input: LocalDevelopmentSessionInput): boolean {
  return (
    input.nodeEnv === "development" &&
    isLoopbackAddress(input.directPeerAddress) &&
    new Set(input.runtimeCapabilities).has(LOCAL_DEVELOPMENT_CAPABILITY)
  );
}

/**
 * Whether a persisted runtime session is a local development one now. The gateway stores the
 * capability only when it authorized it, and this Engine must still be running in development.
 */
export function isLocalDevelopmentSession(runtimeCapabilities: Iterable<string>): boolean {
  return isDevelopment() && new Set(runtimeCapabilities).has(LOCAL_DEVELOPMENT_CAPABILITY);
}

function isLoopbackAddress(address: string | null): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase().split("%", 1)[0] ?? "";
  return normalized === "::1" || normalized.startsWith("127.") || normalized.startsWith("::ffff:127.");
}
