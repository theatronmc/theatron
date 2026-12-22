import { Logger } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jwtKeyFiles } from "engine/shared/environment/identity.ts";
import { isProduction } from "engine/shared/environment/runtime.ts";

/**
 * RS256 JWT keys loaded from disk. Defaults to `jwt-keys/jwt.key(.pub)` at the repo
 * root; override with JWT_PRIVATE_KEY_FILE / JWT_PUBLIC_KEY_FILE. Generate the keys with
 * `bun run keys:generate`. With no keys at all the module falls back to an insecure
 * HS256 dev secret in non-production (auth still works locally, but is NOT secure); in
 * production it refuses to start.
 *
 * CONTAINER DEPLOYMENT: the generated `.env` points at `../../jwt-keys/jwt.key`, which is
 * correct for local dev (the engine runs with cwd=apps/engine). The production image has
 * WORKDIR=/app, where that path resolves OUTSIDE the container. Mount the keys and set
 * absolute paths, e.g.
 *
 *   docker run -v /srv/keys:/app/jwt-keys:ro \
 *     -e JWT_PRIVATE_KEY_FILE=/app/jwt-keys/jwt.key \
 *     -e JWT_PUBLIC_KEY_FILE=/app/jwt-keys/jwt.key.pub …
 *
 * (or inject the PEMs from your secret manager and write them to those paths at start).
 */
function keyPaths() {
  const root = process.cwd();
  const configured = jwtKeyFiles();
  return {
    privatePath: configured.privatePath ?? join(root, "jwt-keys", "jwt.key"),
    publicPath: configured.publicPath ?? join(root, "jwt-keys", "jwt.key.pub"),
  };
}

const DEV_FALLBACK_SECRET = "DEV_INSECURE_FALLBACK_DO_NOT_USE";

export interface JwtClaims {
  issuer: string;
  audience: string;
}

/**
 * `iss`/`aud`, stamped on every token AND required when verifying. Without them two
 * engines that share a copied `jwt-keys/` dir happily accept each other's tokens — the
 * signature is valid, and nothing else says which engine the token was minted for.
 *
 * The ONLY source is config.yml (`auth.issuer` / `auth.audience`, project-specific).
 * There is no JWT_ISSUER / JWT_AUDIENCE env override: ConfigService reads the YAML
 * before process.env, so the env vars lost to the committed file anyway — a duplicate
 * that could only ever disagree.
 */
export function jwtClaims(config: ConfigService): JwtClaims {
  return {
    issuer: config.get<string>("auth.issuer") || "apeyron-engine",
    audience: config.get<string>("auth.audience") || "apeyron-engine",
  };
}

export type JwtKeys = { mode: "rs256"; privateKey: string; publicKey: string } | { mode: "dev-hs256" };

function readKey(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

let cached: JwtKeys | null = null;

/**
 * Resolve the signing/verification keys ONCE, reading each file INDEPENDENTLY.
 *
 * Reading both in a single try meant a readable public key plus an unreadable private one
 * silently fell back to HS256 for signing while verification stayed on RS256: every
 * request 401'd, with nothing in the logs pointing at the cause. A half-provisioned pair
 * is always a deployment mistake, so it is fatal and says exactly which file is missing.
 */
export function resolveJwtKeys(): JwtKeys {
  if (cached) return cached;
  const logger = new Logger("JwtKeyProvider");
  const { privatePath, publicPath } = keyPaths();
  const privateKey = readKey(privatePath);
  const publicKey = readKey(publicPath);

  if (privateKey && publicKey) {
    cached = { mode: "rs256", privateKey, publicKey };
    return cached;
  }
  if (privateKey || publicKey) {
    const missing = privateKey ? publicPath : privatePath;
    const found = privateKey ? privatePath : publicPath;
    logger.error(
      `Partial JWT key pair: read ${found} but could NOT read ${missing}. ` +
        "Signing and verification would disagree and every request would 401. " +
        "Provision both files (see JWT_PRIVATE_KEY_FILE / JWT_PUBLIC_KEY_FILE) or neither.",
    );
    throw new Error(`Incomplete JWT key pair — missing ${missing}`);
  }
  if (isProduction()) {
    logger.error(
      `JWT keys not found (${privatePath}) in production. Run 'bun run keys:generate' and provision them. Refusing to start.`,
    );
    throw new Error("JWT keys missing in production");
  }
  logger.warn(
    `JWT keys not found (${privatePath}). Run 'bun run keys:generate'. Using an insecure dev secret — DO NOT use in production.`,
  );
  cached = { mode: "dev-hs256" };
  return cached;
}

export function buildJwtModule() {
  return JwtModule.registerAsync({
    global: true,
    imports: [ConfigModule],
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      const keys = resolveJwtKeys();
      const claims = jwtClaims(config);
      return keys.mode === "rs256"
        ? {
            privateKey: keys.privateKey,
            publicKey: keys.publicKey,
            signOptions: { algorithm: "RS256" as const, ...claims },
            verifyOptions: { algorithms: ["RS256" as const], ...claims },
          }
        : {
            secret: DEV_FALLBACK_SECRET,
            signOptions: { algorithm: "HS256" as const, ...claims },
            verifyOptions: { algorithms: ["HS256" as const], ...claims },
          };
    },
  });
}

/** The RS256 public key, for the passport strategy and for external verifiers. */
export function readJwtPublicKey(): string | null {
  const keys = resolveJwtKeys();
  return keys.mode === "rs256" ? keys.publicKey : null;
}

export { DEV_FALLBACK_SECRET };
