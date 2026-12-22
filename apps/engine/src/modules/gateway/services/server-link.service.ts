import { Inject, Injectable } from "@nestjs/common";
import {
  MAP_VIEWPORT_CAPABILITY,
  PROTECTED_RUNTIME_CAPABILITY,
  type ServerLinkState,
} from "@apeyron-engineering/shared-types";
import { BedrockPlanService, type Server } from "engine/modules/core";
import { enrollmentTokenStatus } from "./installation-enrollment-token.service.ts";
import { InstallationEnrollmentTokenRepository } from "engine/modules/gateway/database/repositories/installation-enrollment-token.repository.ts";
import {
  SESSION_REGISTRY,
  type LinkSession,
  type SessionRegistry,
} from "engine/modules/gateway/ports/session-registry.port.ts";

@Injectable()
export class ServerLinkService {
  constructor(
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    private readonly bedrockPlans: BedrockPlanService,
    private readonly enrollmentTokens: InstallationEnrollmentTokenRepository,
  ) {}

  async stateFor(server: Server): Promise<ServerLinkState> {
    const [session, bedrock, token] = await Promise.all([
      this.registry.get(server.id),
      this.bedrockPlans.statusesFor([server]),
      this.enrollmentTokens.latestForServer(server.id),
    ]);
    const health = session?.moduleHealth;
    return {
      ...buildState(server, session),
      bedrock: bedrock.get(server.id),
      firstLink: {
        token: token ? enrollmentTokenStatus(token) : "none",
        lastFailure:
          server.lastEnrollmentFailure && server.lastEnrollmentFailureAt
            ? { reason: server.lastEnrollmentFailure, at: server.lastEnrollmentFailureAt.toISOString() }
            : null,
        firstLinkedAt: server.firstLinkedAt?.toISOString() ?? null,
        modules: health ? { desired: health.desired, loaded: health.loaded.length } : null,
      },
    };
  }

  async stateForMany(servers: Server[]): Promise<Map<string, ServerLinkState>> {
    const [live, bedrock] = await Promise.all([
      this.registry.sessionsAmong(servers.map((s) => s.id)),
      this.bedrockPlans.statusesFor(servers),
    ]);
    return new Map(
      servers.map((s) => [s.id, { ...buildState(s, live.get(s.id) ?? null), bedrock: bedrock.get(s.id) }]),
    );
  }
}

function linkStatus(session: LinkSession | null, server: Server): ServerLinkState["status"] {
  if (session) return "online";
  return server.lastSeenAt ? "offline" : "never-connected";
}

function buildState(server: Server, session: LinkSession | null): ServerLinkState {
  return {
    status: linkStatus(session, server),
    liveConnectionToken: session?.connectionId ?? null,
    lastSeenAt: server.lastSeenAt?.toISOString() ?? null,
    pluginVersion: server.pluginVersion ?? null,
    pluginTarget: server.pluginTarget ?? null,
    minecraftVersion: server.minecraftVersion ?? null,
    onlinePlayers: session?.onlinePlayers ?? null,
    tps: session?.tps ?? null,
    supportsProtectedRuntime: session?.runtimeCapabilities?.includes(PROTECTED_RUNTIME_CAPABILITY) ?? false,
    supportsMapViewport: session?.runtimeCapabilities?.includes(MAP_VIEWPORT_CAPABILITY) ?? false,
    moduleHealth: session?.moduleHealth ?? null,
  };
}
