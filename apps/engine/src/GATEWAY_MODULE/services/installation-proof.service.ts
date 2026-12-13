import { Injectable } from "@nestjs/common";
import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import {
  ServerTokenService,
  type ServerJwtPayload,
} from "./server-token.service.ts";
import { ServerInstallationRepository } from "../database/repositories/server-installation.repository.ts";
import type { ServerInstallation } from "../database/entities/server-installation.entity.ts";

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const NONCE_TTL_MS = 10 * 60 * 1000;
const HASH_RE = /^[0-9a-f]{64}$/;
const NONCE_RE = /^[A-Za-z0-9._:-]{8,96}$/;

export class InstallationProofError extends Error {}

export interface VerifiedInstallationProof {
  token: ServerJwtPayload & {
    installationId: string;
    proofKeyFingerprint: string;
  };
  installation: ServerInstallation;
}

export interface InstallationProofRequestInput {
  headers: IncomingHttpHeaders;
  method: string;
  path: string;
  rawBody?: Buffer;
}

interface InstallationProofHeaders {
  timestamp: string;
  nonce: string;
  bodyHash: string;
  signature: string;
}

@Injectable()
export class InstallationProofService {
  constructor(
    private readonly tokens: ServerTokenService,
    private readonly installations: ServerInstallationRepository,
  ) {}

  verify(input: InstallationProofRequestInput): Promise<VerifiedInstallationProof> {
    return this.verifyWith(input, (raw) => this.tokens.verifyServerToken(raw));
  }

  /**
   * The same proof check as {@link verify}, except that the server token may be expired (within
   * `SERVER_TOKEN_RENEWAL_GRACE_MS`). Only the token renewal route may call this: there the
   * Ed25519 proof from the installation's own key is the authentication and the token is just the
   * selector naming which installation signs. Everything else stays exactly as strict — the row
   * must still be the ACTIVE installation for that tenant/server/fingerprint, and the nonce is
   * consumed like any other proof.
   */
  verifyForRenewal(input: InstallationProofRequestInput): Promise<VerifiedInstallationProof> {
    return this.verifyWith(input, (raw) => this.tokens.verifyServerTokenForRenewal(raw));
  }

  private async verifyWith(
    input: InstallationProofRequestInput,
    verifyToken: (raw: string) => Promise<ServerJwtPayload>,
  ): Promise<VerifiedInstallationProof> {
    const token = await this.readInstallationBoundToken(input.headers, verifyToken);
    const proof = this.readProofHeaders(input.headers);
    const installation = await this.installations.findActiveForProofAcrossTenants({
      tenantId: token.tenantId,
      serverId: token.serverId,
      installationId: token.installationId,
      proofKeyFingerprint: token.proofKeyFingerprint,
    });
    if (!installation) throw new InstallationProofError("Invalid installation proof.");

    this.verifyTimestamp(proof.timestamp);
    this.verifyBodyHash(input.rawBody, proof.bodyHash);
    const payload = this.proofPayload(input.method, input.path, proof);
    const ok = verify(
      null,
      Buffer.from(payload, "utf8"),
      createPublicKey(installation.proofPublicKeyPem),
      Buffer.from(proof.signature, "base64url"),
    );
    if (!ok) throw new InstallationProofError("Invalid installation proof.");

    await this.consumeNonce(installation, proof.nonce);
    return { token, installation };
  }

  private async readInstallationBoundToken(
    headers: IncomingHttpHeaders,
    verifyToken: (raw: string) => Promise<ServerJwtPayload>,
  ): Promise<
    ServerJwtPayload & {
      installationId: string;
      proofKeyFingerprint: string;
    }
  > {
    const header = headers.authorization ?? "";
    if (Array.isArray(header) || !header.startsWith("Bearer ")) {
      throw new InstallationProofError("Missing server token");
    }
    const raw = header.slice("Bearer ".length).trim();
    if (!raw) throw new InstallationProofError("Missing server token");
    const token = await verifyToken(raw);
    if (!token.installationId || !token.proofKeyFingerprint) {
      throw new InstallationProofError("Installation-bound server token required.");
    }
    return token as ServerJwtPayload & {
      installationId: string;
      proofKeyFingerprint: string;
    };
  }

  private readProofHeaders(headers: IncomingHttpHeaders): InstallationProofHeaders {
    const timestamp = singleHeader(headers, "x-theatron-proof-timestamp");
    const nonce = singleHeader(headers, "x-theatron-proof-nonce");
    const bodyHash = singleHeader(headers, "x-theatron-proof-body-sha256");
    const signature = singleHeader(headers, "x-theatron-proof-signature");
    if (!timestamp || !nonce || !bodyHash || !signature) {
      throw new InstallationProofError("Missing installation proof.");
    }
    if (!NONCE_RE.test(nonce) || !HASH_RE.test(bodyHash)) {
      throw new InstallationProofError("Invalid installation proof.");
    }
    return { timestamp, nonce, bodyHash, signature };
  }

  private verifyTimestamp(timestamp: string): void {
    const millis = Date.parse(timestamp);
    if (!Number.isFinite(millis) || Math.abs(Date.now() - millis) > MAX_CLOCK_SKEW_MS) {
      throw new InstallationProofError("Installation proof timestamp is too old.");
    }
  }

  private verifyBodyHash(rawBody: Buffer | undefined, bodyHash: string): void {
    const actual = createHash("sha256").update(rawBody ?? Buffer.alloc(0)).digest("hex");
    if (!safeEqualHex(actual, bodyHash)) {
      throw new InstallationProofError("Invalid installation proof.");
    }
  }

  private proofPayload(
    method: string,
    path: string,
    proof: InstallationProofHeaders,
  ): string {
    return [
      method.toUpperCase(),
      path,
      proof.timestamp,
      proof.nonce,
      proof.bodyHash,
    ].join("\n");
  }

  private async consumeNonce(
    installation: ServerInstallation,
    nonce: string,
  ): Promise<void> {
    try {
      await this.installations.recordProofNonceAcrossTenants({
        tenantId: installation.tenantId,
        installationId: installation.id,
        nonce,
        expiresAt: new Date(Date.now() + NONCE_TTL_MS),
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new InstallationProofError("Installation proof was already used.");
      }
      throw error;
    }
  }
}

function singleHeader(headers: IncomingHttpHeaders, name: string): string | null {
  const value = headers[name];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function safeEqualHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}
