import { NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";

/**
 * The fence every atomic authoring mutation takes first — the save unit and chapter install alike:
 * the tenant's Server, then its Composition, both FOR UPDATE, in that order, so two writers to one
 * composition serialize and never deadlock on each other.
 */
export async function lockAuthoringComposition(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
): Promise<Server> {
  const identity = await manager.findOne(ServerComposition, { where: { id: compositionId, tenantId } });
  if (!identity) throw new NotFoundException("Composition not found");
  const server = await manager.findOne(Server, {
    where: { id: identity.serverId, tenantId },
    lock: { mode: "pessimistic_write" },
  });
  if (!server) throw new NotFoundException("Server not found");
  const locked = await manager.findOne(ServerComposition, {
    where: { id: compositionId, tenantId, serverId: server.id },
    lock: { mode: "pessimistic_write" },
  });
  if (!locked) throw new NotFoundException("Composition not found");
  return server;
}
