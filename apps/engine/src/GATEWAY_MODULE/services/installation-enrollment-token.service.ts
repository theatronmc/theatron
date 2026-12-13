import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DeploymentTrust } from "../ports/deployment-trust.ts";
import { createHash, randomBytes } from "node:crypto";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { InstallationEnrollmentTokenRepository } from "../database/repositories/installation-enrollment-token.repository.ts";
import type { InstallationEnrollmentToken } from "../database/entities/installation-enrollment-token.entity.ts";

const ENROLLMENT_TOKEN_BYTES = 32;
const ENROLLMENT_TOKEN_TTL_MS = 15 * 60 * 1000;

export interface InstallationEnrollmentTokenIssue {
  id: string;
  token: string;
  tenantId: string;
  serverId: string;
  expiresAt: string;
  status: InstallationEnrollmentTokenStatus;
}

export interface InstallationEnrollmentTokenStatusView {
  id: string | null;
  tenantId: string;
  serverId: string;
  expiresAt: string | null;
  status: InstallationEnrollmentTokenStatus | "none";
}

export type InstallationEnrollmentTokenStatus =
  | "pending"
  | "consumed"
  | "revoked"
  | "expired";

@Injectable()
export class InstallationEnrollmentTokenService {
  constructor(
    private readonly trust: DeploymentTrust,
    private readonly servers: ServerRepository,
    private readonly tokens: InstallationEnrollmentTokenRepository,
  ) {}

  async issueForServer(serverId: string): Promise<InstallationEnrollmentTokenIssue> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    if (!server.active) {
      throw new BadRequestException(
        `Server ${server.name} is inactive. Reactivate it before linking.`,
      );
    }

    const now = new Date();
    await this.tokens.revokePendingForServer(serverId, now);
    const token = generateEnrollmentToken();
    const row = await this.tokens.createToken({
      serverId,
      tokenHash: hashEnrollmentToken(token, this.trust.issuer),
      expiresAt: new Date(now.getTime() + ENROLLMENT_TOKEN_TTL_MS),
    });

    return {
      id: row.id,
      token,
      tenantId: row.tenantId,
      serverId: row.serverId,
      expiresAt: row.expiresAt.toISOString(),
      status: enrollmentTokenStatus(row),
    };
  }

  async latestForServer(serverId: string): Promise<InstallationEnrollmentTokenStatusView> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const row = await this.tokens.latestForServer(serverId);
    if (!row) {
      return {
        id: null,
        tenantId: server.tenantId,
        serverId: server.id,
        expiresAt: null,
        status: "none",
      };
    }
    return {
      id: row.id,
      tenantId: row.tenantId,
      serverId: row.serverId,
      expiresAt: row.expiresAt.toISOString(),
      status: enrollmentTokenStatus(row),
    };
  }
}

export function hashEnrollmentToken(token: string, issuer: string | null): string {
  const digest = createHash("sha256");
  if (issuer !== null) digest.update(issuer).update("\0");
  return digest.update(token, "utf8").digest("hex");
}

function generateEnrollmentToken(): string {
  return `theatron_enroll_${randomBytes(ENROLLMENT_TOKEN_BYTES).toString("base64url")}`;
}

export function enrollmentTokenStatus(
  row: Pick<InstallationEnrollmentToken, "consumedAt" | "revokedAt" | "expiresAt">,
): InstallationEnrollmentTokenStatus {
  if (row.consumedAt) return "consumed";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() <= Date.now()) return "expired";
  return "pending";
}
