import { Injectable, NotFoundException } from "@nestjs/common";
import { ServerService } from "engine/modules/core";
import { ServerInstallationRepository } from "engine/modules/gateway/database/repositories/server-installation.repository.ts";
import { ServerSessionRepository } from "engine/modules/gateway/database/repositories/server-session.repository.ts";
import type { ServerInstallationStatus } from "engine/modules/gateway/database/entities/server-installation.entity.ts";

export interface ServerInstallationDiagnostics {
  serverId: string;
  serverName: string;
  status: "not_linked" | "server_inactive" | ServerInstallationStatus;
  installations: Array<{
    id: string;
    status: ServerInstallationStatus;
    proofKeyFingerprint: string;
    wrappingKeyFingerprint: string;
    createdAt: string;
    supersededAt: string | null;
    lastConnectionAt: string | null;
  }>;
}

function diagnosticStatus(
  serverActive: boolean,
  activeStatus: ServerInstallationStatus | undefined,
  hasInstallations: boolean,
): ServerInstallationDiagnostics["status"] {
  if (!serverActive) return "server_inactive";
  if (activeStatus) return activeStatus;
  return hasInstallations ? "superseded" : "not_linked";
}

@Injectable()
export class InstallationDiagnosticsService {
  constructor(
    private readonly servers: ServerService,
    private readonly installations: ServerInstallationRepository,
    private readonly sessions: ServerSessionRepository,
  ) {}

  async forServer(serverId: string): Promise<ServerInstallationDiagnostics> {
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
    const rows = await this.installations.listForServer(serverId);
    const sessions = await this.sessions.recentForServer(serverId, 100);
    const active = rows.find((row) => row.status === "active");
    const status = diagnosticStatus(server.active, active?.status, rows.length > 0);
    return {
      serverId: server.id,
      serverName: server.name,
      status,
      installations: rows.map((row) => ({
        id: row.id,
        status: row.status,
        proofKeyFingerprint: row.proofKeyFingerprint,
        wrappingKeyFingerprint: row.wrappingKeyFingerprint,
        createdAt: row.createdAt.toISOString(),
        supersededAt: row.supersededAt?.toISOString() ?? null,
        lastConnectionAt:
          sessions.find((session) => session.installationId === row.id)?.connectedAt.toISOString() ?? null,
      })),
    };
  }
}
