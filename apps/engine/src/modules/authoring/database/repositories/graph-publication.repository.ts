import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { createHash } from "node:crypto";
import {
  canonicalJson,
  CONTENT_KIND,
  FLOW_BOOK_MAX_ALL_PAGES,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { Server } from "engine/modules/core";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { ServerComposition } from "engine/modules/authoring/database/entities/server-composition.entity.ts";
import { projectedNpcPages } from "./flow-book-state.ts";
import type { GraphPublications } from "engine/modules/authoring/ports/graph-publications.ts";

@Injectable()
export class GraphPublicationRepository
  extends TenantScopedRepository<CompositionComponent>
  implements GraphPublications
{
  constructor(data: DataSource, context: TenantContextService) {
    super(data.getRepository(CompositionComponent), context);
  }

  async capture<T>(
    serverId: string,
    capture: (rows: CompositionComponent[], manager: EntityManager) => Promise<T>,
    manager?: EntityManager,
  ): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    const read = async (manager: EntityManager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, tenantId },
        lock: { mode: "pessimistic_read" },
      });
      if (!server) throw new NotFoundException("Server not found");
      const composition = await manager.findOne(ServerComposition, {
        where: { serverId, tenantId },
        lock: { mode: "pessimistic_read" },
      });
      const rows = composition
        ? await manager
            .getRepository(CompositionComponent)
            .createQueryBuilder("component")
            .where(
              "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind = :kind AND component.deletedAt IS NULL",
              { tenantId, compositionId: composition.id, kind: CONTENT_KIND.FLOW_GRAPH },
            )
            .orderBy("component.id", "ASC")
            .take(33)
            .setLock("pessimistic_read")
            .getMany()
        : [];
      return capture(rows, manager);
    };
    return manager ? read(manager) : this.unscoped().manager.transaction(read);
  }

  /** The dialogues stored as components and those NPC pages hold (Sprint 154b), in `authoredConversations`' shape. */
  async captureDialogues<T>(
    serverId: string,
    reader: (rows: ReadonlyArray<{ key: string; body: Record<string, unknown> }>) => T,
    manager?: EntityManager,
  ): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    const capture = async (transaction: EntityManager) => {
      const composition = await transaction.findOne(ServerComposition, {
        where: { tenantId, serverId },
        lock: { mode: "pessimistic_read" },
      });
      if (!composition) return reader([]);
      const rows = await transaction
        .getRepository(CompositionComponent)
        .createQueryBuilder("component")
        .where(
          "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind = :kind AND component.deletedAt IS NULL",
          { tenantId, compositionId: composition.id, kind: CONTENT_KIND.GLOBAL_FLOW },
        )
        .andWhere("(component.key = :aggregate OR component.key LIKE :prefix)", {
          aggregate: "server:conversations",
          prefix: "conversation:%",
        })
        .orderBy("component.id", "ASC")
        .setLock("pessimistic_read")
        .getMany();
      const pages = await projectedNpcPages(transaction, tenantId, composition.id, true);
      return reader([...rows, ...pages.dialogues]);
    };
    return manager ? capture(manager) : this.unscoped().manager.transaction(capture);
  }

  async freezeStoryResources(
    serverId: string,
    keys: string[],
    manager: EntityManager,
    kind: typeof CONTENT_KIND.VARIABLE | typeof CONTENT_KIND.EXTERNAL_VALUE,
    type?: StoryVariableBody["type"],
  ): Promise<ReadonlyMap<string, string>> {
    const tenantId = this.tenantCtx.requireTenantId();
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId, serverId },
      lock: { mode: "pessimistic_read" },
    });
    if (!composition || !keys.length) return new Map();
    const rows = await manager
      .getRepository(CompositionComponent)
      .createQueryBuilder("component")
      .where(
        "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind = :kind AND component.key IN (:...keys) AND component.deletedAt IS NULL",
        { tenantId, compositionId: composition.id, kind, keys },
      )
      .orderBy("component.id", "ASC")
      .setLock("pessimistic_read")
      .getMany();
    return new Map(
      rows
        .filter((row) => type === undefined || row.body.type === type)
        .map((row) => [
          row.key,
          createHash("sha256")
            .update(
              canonicalJson({
                key: row.key,
                schemaVersion: row.schemaVersion,
                body: row.body,
                ...(kind === CONTENT_KIND.VARIABLE ? { storyNamespace: composition.storyNamespace } : {}),
              }),
            )
            .digest("hex"),
        ]),
    );
  }
  /** Bound by the authored Book limit; the transaction also freezes membership and page edits. */
  async captureBook<T>(
    serverId: string,
    reader: (rows: CompositionComponent[], storyNamespace: string) => T,
    manager?: EntityManager,
    includeStory = false,
  ): Promise<T | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    const capture = async (transaction: EntityManager) => {
      const composition = await transaction.findOne(ServerComposition, {
        where: { tenantId, serverId },
        lock: { mode: "pessimistic_read" },
      });
      if (!composition) return null;
      const rows = await transaction
        .getRepository(CompositionComponent)
        .createQueryBuilder("component")
        .where(
          "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind IN (:...kinds) AND component.deletedAt IS NULL",
          { tenantId, compositionId: composition.id, kinds: [CONTENT_KIND.FLOW_BOOK, CONTENT_KIND.FLOW_PAGE] },
        )
        .orderBy("component.id", "ASC")
        .take(FLOW_BOOK_MAX_ALL_PAGES + 2)
        .setLock("pessimistic_read")
        .getMany();
      if (rows.length > FLOW_BOOK_MAX_ALL_PAGES + 1) throw new Error("Flow Book exceeds its authored limit");
      if (manager || includeStory) {
        const story = await transaction
          .getRepository(CompositionComponent)
          .createQueryBuilder("component")
          .where(
            "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind IN (:...kinds) AND component.deletedAt IS NULL",
            { tenantId, compositionId: composition.id, kinds: [CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE] },
          )
          .orderBy("component.id", "ASC")
          .setLock("pessimistic_read")
          .getMany();
        rows.push(...story);
      }
      return reader(rows, composition.storyNamespace);
    };
    return manager ? capture(manager) : this.unscoped().manager.transaction(capture);
  }
}
