import type { EntityManager } from "typeorm";
import type { ServerSession } from "engine/modules/gateway/database/entities/server-session.entity.ts";

export interface RuntimeSessionIdentity {
  serverId: string;
  installationId: string;
  sessionId: string;
}

export abstract class ServerSessions {
  abstract lockCurrentRuntime(manager: EntityManager, identity: RuntimeSessionIdentity): Promise<ServerSession>;

  abstract currentForServer(serverId: string): Promise<ServerSession | null>;

  abstract countLinkedServers(): Promise<number>;
}
