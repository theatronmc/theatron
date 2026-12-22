import { createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkSourceStorage } from "./pack-environment.ts";
import { z } from "zod";
import { communityOperatorId } from "engine/shared/environment/community.ts";
import { jwtPrivateKeyFile } from "engine/shared/environment/identity.ts";
import { resourcePackPublicUrlBase } from "engine/shared/environment/resource-pack.ts";

const httpOrigin = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && value === url.origin;
  }, "Expected the panel origin without a path");

/** Unset and empty both mean "not set": an operator clears a default with `COMMUNITY_STORE_URL=`. */
const optionalOrigin = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  httpOrigin.optional(),
);

const keyPath = z
  .string()
  .min(1)
  .refine((path) => path === path.trim());

const schema = z.object({
  THEATRON_PROFILE: z.literal("community").optional(),
  NODE_ENV: z.enum(["production", "development", "test"]).default("production"),
  COMMUNITY_DATABASE_URI: z
    .string()
    .url()
    .regex(/^postgres(ql)?:\/\//),
  COMMUNITY_PANEL_ORIGIN: httpOrigin,
  COMMUNITY_ENGINE_ORIGIN: httpOrigin.optional(),
  /** The store this engine buys from. Unset or empty: no store (`NO_STORE`). */
  COMMUNITY_STORE_URL: optionalOrigin,
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  COMMUNITY_TRUST_DIR: keyPath,
  JWT_PRIVATE_KEY_FILE: keyPath,
  JWT_PUBLIC_KEY_FILE: keyPath,
});

/** What the application reads while it assembles its modules, from the environment of the process. */
export function applicationSettings() {
  const packBase = resourcePackPublicUrlBase();
  return {
    operatorId: communityOperatorId(),
    packOrigin: packBase ? new URL(packBase).origin : null,
    jwtPrivateKeyFile: jwtPrivateKeyFile(),
  };
}

export function communityEnvironment(env: NodeJS.ProcessEnv) {
  const settings = schema.parse(env);
  const origins = [settings.COMMUNITY_PANEL_ORIGIN, settings.COMMUNITY_ENGINE_ORIGIN, settings.COMMUNITY_STORE_URL];
  if (settings.NODE_ENV === "production" && origins.some((origin) => origin && !origin.startsWith("https://"))) {
    throw new Error("Community origins and the store address must use HTTPS in production.");
  }
  if (Object.keys(env).some((name) => name.startsWith("S3_") || name.startsWith("RESOURCE_PACK_")))
    checkSourceStorage(env);
  const key = createPrivateKey(readFileSync(settings.JWT_PRIVATE_KEY_FILE));
  const verifier = createPublicKey(readFileSync(settings.JWT_PUBLIC_KEY_FILE));
  if (
    key.asymmetricKeyType !== "rsa" ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !createPublicKey(key).equals(verifier)
  ) {
    throw new Error("Community requires a matching RSA key pair of at least 2048 bits.");
  }
  return settings;
}
