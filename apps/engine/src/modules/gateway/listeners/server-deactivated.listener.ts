import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { SERVER_DEACTIVATED, type ServerDeactivatedEvent } from "engine/modules/core";
import { LinkGatewayServer } from "engine/modules/gateway/servers/link-gateway.server.ts";

@Injectable()
export class ServerDeactivatedListener {
  constructor(private readonly gateway: LinkGatewayServer) {}

  @OnEvent(SERVER_DEACTIVATED)
  async onServerDeactivated(event: ServerDeactivatedEvent): Promise<void> {
    await this.gateway.closeServerLink(event.serverId);
  }
}
