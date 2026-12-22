import { ConfigService } from "@nestjs/config";
import { ENROLLMENT_TOKEN_TTL_MS } from "@apeyron-engineering/shared-types";
import type { LauncherInstance } from "engine/shared/launcher-instance.ts";
import { enrollmentCredentials } from "engine/modules/gateway/policies/enrollment-code.ts";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DeploymentTrust } from "engine/modules/gateway/ports/deployment-trust.ts";
import { createHash } from "node:crypto";
import { ServerService } from "engine/modules/core";
import { InstallationEnrollmentTokenRepository } from "engine/modules/gateway/database/repositories/installation-enrollment-token.repository.ts";
import type { InstallationEnrollmentToken } from "engine/modules/gateway/database/entities/installation-enrollment-token.entity.ts";

export interface InstallationEnrollmentTokenIssue {
  id: string;
  token: string;
  linkCommand?: string;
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

export type InstallationEnrollmentTokenStatus = "pending" | "consumed" | "revoked" | "expired";

@Injectable()
export class InstallationEnrollmentTokenService {
  constructor(
    private readonly trust: DeploymentTrust,
    private readonly config: ConfigService,
    private readonly servers: ServerService,
    private readonly tokens: InstallationEnrollmentTokenRepository,
  ) {}

  async issueForServer(serverId: string): Promise<InstallationEnrollmentTokenIssue> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    if (!server.active) {
      throw new BadRequestException(`Server ${server.name} is inactive. Reactivate it before linking.`);
    }

    const now = new Date();
    await this.tokens.revokePendingForServer(serverId, now);
    const credentials = enrollmentCredentials(this.config.get<LauncherInstance>("launcher"));
    const row = await this.tokens.createToken({
      serverId,
      tokenHash: hashEnrollmentToken(credentials.token, this.trust.issuer),
      expiresAt: new Date(now.getTime() + ENROLLMENT_TOKEN_TTL_MS),
    });

    return {
      id: row.id,
      ...credentials,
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

export function enrollmentTokenStatus(
  row: Pick<InstallationEnrollmentToken, "consumedAt" | "revokedAt" | "expiresAt">,
): InstallationEnrollmentTokenStatus {
  if (row.consumedAt) return "consumed";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() <= Date.now()) return "expired";
  return "pending";
}
