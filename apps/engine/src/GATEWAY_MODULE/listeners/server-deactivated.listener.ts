import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import {
  SERVER_DEACTIVATED,
  type ServerDeactivatedEvent,
} from "../../CORE_MODULE/events/server.events.ts";
import { LinkGatewayServer } from "../servers/link-gateway.server.ts";

/**
 * Drops a server's live link when CORE reports it unreachable — deactivated or removed
 * (ADR-0035). GATEWAY may import CORE (the event type); CORE never imports GATEWAY, so a
 * deactivation reaches the socket by an emitted fact, not a call — the same one-way shape as
 * `NpcDispatchListener`. The gateway owns the connection map, so the close lives there; this
 * only routes the event to it.
 */
@Injectable()
export class ServerDeactivatedListener {
  constructor(private readonly gateway: LinkGatewayServer) {}

  @OnEvent(SERVER_DEACTIVATED)
  async onServerDeactivated(event: ServerDeactivatedEvent): Promise<void> {
    await this.gateway.closeServerLink(event.serverId);
  }
}
