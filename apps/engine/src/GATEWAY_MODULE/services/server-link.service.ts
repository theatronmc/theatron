import { Inject, Injectable } from "@nestjs/common";
import {
  MAP_VIEWPORT_CAPABILITY,
  PROTECTED_RUNTIME_CAPABILITY,
  type ServerLinkState,
} from "@apeyron-engineering/shared-types";
import type { Server } from "../../CORE_MODULE/database/entities/server.entity.ts";
import { BedrockPlanService } from "../../CORE_MODULE/services/bedrock-plan.service.ts";
import { enrollmentTokenStatus } from "./installation-enrollment-token.service.ts";
import { InstallationEnrollmentTokenRepository } from "../database/repositories/installation-enrollment-token.repository.ts";
import {
  SESSION_REGISTRY,
  type LinkSession,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";

/**
 * "Is this server linked, and what is it running?" — the one place live presence and
 * durable history are combined into the shape the dashboard renders.
 *
 * ## The three states, and why it is not a boolean
 *
 * - `online` — a live session exists in the registry right now.
 * - `offline` — no live session, but `lastSeenAt` is set: it HAS linked before.
 * - `never-connected` — no live session and no `lastSeenAt`: the operator has downloaded
 *   the jar and something between there and here did not work.
 *
 * The third state is the one the install funnel is measured on (ADR-0016). An operator
 * staring at `offline` on a server that never once connected is being told their server
 * went down, when what actually happened is that the install never finished — a
 * misdiagnosis that costs a support conversation and, more often, the customer.
 */
@Injectable()
export class ServerLinkService {
  constructor(
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    private readonly bedrockPlans: BedrockPlanService,
    private readonly enrollmentTokens: InstallationEnrollmentTokenRepository,
  ) {}

  /** One server's state, with the `firstLink` block the connect page polls (Sprint 203). */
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

  /**
   * Link state for a page of servers, in ONE registry round-trip.
   *
   * The per-server form in a loop is N round-trips, which is free against a `Map` and
   * emphatically not against Redis. Writing the list path this way now means the adapter
   * swap does not quietly turn a server list into a fan-out.
   */
  async stateForMany(servers: Server[]): Promise<Map<string, ServerLinkState>> {
    const [live, bedrock] = await Promise.all([
      this.registry.sessionsAmong(servers.map((s) => s.id)),
      // The desired Bedrock state (ADR-0147): one query for the page's lanes, not one per server.
      this.bedrockPlans.statusesFor(servers),
    ]);
    return new Map(
      servers.map((s) => [s.id, { ...buildState(s, live.get(s.id) ?? null), bedrock: bedrock.get(s.id) }]),
    );
  }
}

/**
 * `session` is the LIVE entry or `null`. Presence figures are read from it and from
 * nowhere else, which is what makes them un-stale by construction: with no live session
 * there is no number to report, so the fields are `null` rather than the last thing we
 * happened to hear. An offline server reporting "0 players" would be a claim the engine is
 * in no position to make.
 */
function buildState(
  server: Server,
  session: LinkSession | null,
): ServerLinkState {
  return {
    status: session ? "online" : server.lastSeenAt ? "offline" : "never-connected",
    liveConnectionToken: session?.connectionId ?? null,
    lastSeenAt: server.lastSeenAt?.toISOString() ?? null,
    pluginVersion: server.pluginVersion ?? null,
    pluginTarget: server.pluginTarget ?? null,
    minecraftVersion: server.minecraftVersion ?? null,
    onlinePlayers: session?.onlinePlayers ?? null,
    tps: session?.tps ?? null,
    supportsProtectedRuntime:
      session?.runtimeCapabilities?.includes(PROTECTED_RUNTIME_CAPABILITY) ?? false,
    supportsMapViewport:
      session?.runtimeCapabilities?.includes(MAP_VIEWPORT_CAPABILITY) ?? false,
    moduleHealth: session?.moduleHealth ?? null,
  };
}
