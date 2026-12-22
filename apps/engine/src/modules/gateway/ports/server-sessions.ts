import type { EntityManager } from "typeorm";
import type { ServerSession } from "engine/modules/gateway/database/entities/server-session.entity.ts";

/** Which link a piece of installation-bound work runs for. */
export interface RuntimeSessionIdentity {
  serverId: string;
  installationId: string;
  sessionId: string;
}

/** The link sessions of the current workspace's servers, as code outside the gateway reads them. */
export abstract class ServerSessions {
  /**
   * Locks the live session, its installation and its server inside the caller's transaction, so
   * the work that follows sees a link that cannot be superseded under it. Throws a 404 when the
   * session is no longer current.
   */
  abstract lockCurrentRuntime(manager: EntityManager, identity: RuntimeSessionIdentity): Promise<ServerSession>;

  /** The server's live session: connected, heartbeating, on an active installation and server. */
  abstract currentForServer(serverId: string): Promise<ServerSession | null>;

  /** Distinct servers of the current workspace that ever connected. */
  abstract countLinkedServers(): Promise<number>;
}
