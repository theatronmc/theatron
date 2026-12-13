import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  buildServerRulesProjection,
  canonicalJson,
  CONTENT_KIND,
  type ServerRulesProjection,
} from "@apeyron-engineering/shared-types";
import { DataSource, type EntityManager } from "typeorm";
import type { UpdateServerDto } from "../../../CORE_MODULE/dtos/server.dto.ts";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { CompositionComponent } from "../entities/composition-component.entity.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";

/** Atomic compatibility seam between the Server API and normalized Server Settings authoring. */
@Injectable()
export class ServerSettingsRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantCtx: TenantContextService,
  ) {}

  async updateServerAndSettings(
    serverId: string,
    patch: UpdateServerDto,
  ): Promise<void> {
    if (!patch.expectedUpdatedAt) {
      throw new BadRequestException(
        "The settings version is missing. Reload the page and try again.",
      );
    }
    const tenantId = this.tenantCtx.requireTenantId();
    await this.dataSource.transaction(async (manager) => {
      const server = await this.lockServer(manager, tenantId, serverId);
      if (server.updatedAt.toISOString() !== patch.expectedUpdatedAt) {
        throw new ConflictException({
          message: `The settings for "${server.name}" were saved by another member. Reload before trying again.`,
          currentUpdatedAt: server.updatedAt.toISOString(),
        });
      }
      const serverPatch = { ...patch };
      delete serverPatch.expectedUpdatedAt;
      manager.merge(Server, server, serverPatch);
      const updated = await manager.save(Server, server);
      await this.writeSettingsComponent(manager, tenantId, updated);
    });
  }

  async reconcile(serverId: string): Promise<ServerRulesProjection> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      const server = await this.lockServer(manager, tenantId, serverId);
      return this.writeSettingsComponent(manager, tenantId, server);
    });
  }

  private async lockServer(
    manager: EntityManager,
    tenantId: string,
    serverId: string,
  ): Promise<Server> {
    const server = await manager.findOne(Server, {
      where: { tenantId, id: serverId },
      lock: { mode: "pessimistic_write" },
    });
    if (!server) throw new NotFoundException("Server not found");
    return server;
  }

  /**
   * Writes only the settings projection. The uploaded base pack is NOT touched here: it is
   * owned by the `server:resource-pack` component, saved through its own Authoring Save Unit.
   * This used to rewrite that component on every settings save, which fought the Save Unit
   * for the same row.
   */
  private async writeSettingsComponent(
    manager: EntityManager,
    tenantId: string,
    server: Server,
  ): Promise<ServerRulesProjection> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(ServerComposition)
      .values({ tenantId, serverId: server.id })
      .orIgnore()
      .execute();
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId, serverId: server.id },
      lock: { mode: "pessimistic_write" },
    });
    if (!composition)
      throw new NotFoundException("Server Composition not found");

    await manager
      .createQueryBuilder()
      .insert()
      .into(CompositionComponent)
      .values({
        tenantId,
        compositionId: composition.id,
        kind: CONTENT_KIND.SERVER_SETTINGS,
        key: "server:settings",
        label: "Server settings",
        schemaVersion: 1,
        body: {},
        authoringMetadata: {},
        lockVersion: 1,
      })
      .orIgnore()
      .execute();
    const component = await manager.findOne(CompositionComponent, {
      where: {
        tenantId,
        compositionId: composition.id,
        key: "server:settings",
      },
      withDeleted: true,
      lock: { mode: "pessimistic_write" },
    });
    if (!component)
      throw new NotFoundException("Settings component not found");

    const projection = buildServerRulesProjection({
      difficulty: server.difficulty ?? null,
      defaultGameMode: server.defaultGameMode ?? null,
      gameRules: server.gameRules ?? undefined,
      operationalSettings: server.operationalSettings ?? undefined,
    });
    const body: Record<string, unknown> = { ...component.body, ...projection };
    // Pre-sprint-136 bodies carried the archive inline; the conversion migration stripped it,
    // and any row that predates it converges here.
    delete body.resourcePackArchive;
    if (
      component.deletedAt === null &&
      canonicalJson(body) === canonicalJson(component.body)
    ) {
      return projection;
    }
    const updated = await manager.update(
      CompositionComponent,
      { tenantId, id: component.id, lockVersion: component.lockVersion },
      {
        body: body as never,
        schemaVersion: 1,
        deletedAt: null,
        lockVersion: () => '"lock_version" + 1',
      },
    );
    if (updated.affected !== 1) {
      throw new ConflictException(
        "The settings were changed by another request. Try again.",
      );
    }
    return projection;
  }
}
