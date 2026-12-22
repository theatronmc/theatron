export const SERVER_DEACTIVATED = "core.server.deactivated";

export interface ServerDeactivatedEvent {
  tenantId: string;
  serverId: string;
}
