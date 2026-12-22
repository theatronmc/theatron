import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { ServerType } from "engine/modules/core/database/enums/server-type.enum.ts";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import { USAGE_POLICY, type UsagePolicy } from "engine/modules/tenancy";
import { SERVER_DEACTIVATED, type ServerDeactivatedEvent } from "engine/modules/core/events/server.events.ts";
import { BEDROCK_SUPPORT_CHANGED, type BedrockSupportChangedEvent } from "engine/modules/core/events/bedrock.events.ts";
import type { CreateServerDto, UpdateServerDto } from "engine/modules/core/dtos/server.dto.ts";
import type { Server } from "engine/modules/core/database/entities/server.entity.ts";
import { DEFAULT_LIMIT, type PagedResult } from "engine/modules/core/dtos/list-query.dto.ts";
import { ServerSettingsWriter } from "engine/modules/core/ports/server-settings-writer.ts";
import {
  PAPER_1_21_4_PROPERTY_CATALOG,
  NPC_CAPABILITY_CATALOG,
  NPC_ENTITY_TYPE_CATALOG,
  NPC_ENTITY_TYPE_CATALOG_HASH,
  NPC_ENTITY_TYPE_CATALOG_VERSION,
  PINNED_NPC_ENTITY_TYPES,
  RUNTIME_ITEM_CAPABILITIES,
  runtimeItemCapabilityVersion,
  npcDescriptorWithRuntimeSupport,
  type ContentCapabilityCatalog,
  type NamespacedKey,
  type NpcCapabilityCatalog,
  type ServerContentCapabilityResponse,
  type ServerNpcCapabilityResponse,
} from "@apeyron-engineering/shared-types";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

@Injectable()
export class ServerService {
  private readonly logger = new Logger(ServerService.name);

  constructor(
    private readonly servers: ServerRepository,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly events: EventEmitter2,
    private readonly serverSettings: ServerSettingsWriter,
  ) {}

  private announceUnreachable(server: { id: string; tenantId: string }): void {
    this.events.emit(SERVER_DEACTIVATED, {
      tenantId: server.tenantId,
      serverId: server.id,
    } satisfies ServerDeactivatedEvent);
  }

  async create(dto: CreateServerDto): Promise<Server> {
    const data = {
      name: dto.name,
      declaredMinecraftVersion: dto.declaredMinecraftVersion ?? null,
      type: dto.type ?? ServerType.PRIVATE,
      aiEngineUrl: dto.aiEngineUrl ?? null,
      licenseKey: null,
      active: true,
    };
    const payloadHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const server = await this.servers.createGated(
      data,
      (current, manager) => this.limits.assertBelow("servers.max", current, manager),
      { requestId: dto.creationRequestId, payloadHash },
    );
    this.logger.log(`Server ${server.id} created`);
    return stripLicenseKey(server);
  }

  async list(options: { search?: string; limit?: number; offset?: number }): Promise<PagedResult<Server>> {
    const limit = options.limit ?? DEFAULT_LIMIT;
    const offset = options.offset ?? 0;
    const [rows, total] = await this.servers.page({
      search: options.search,
      limit,
      offset,
    });
    return { data: rows.map(stripLicenseKey), total, limit, offset };
  }

  async listOrderedByPresence(options: {
    onlineIds: string[];
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<PagedResult<Server>> {
    const limit = options.limit ?? DEFAULT_LIMIT;
    const offset = options.offset ?? 0;
    const [rows, total] = await this.servers.pageOrderedByPresence({
      onlineIds: options.onlineIds,
      search: options.search,
      limit,
      offset,
    });
    return { data: rows.map(stripLicenseKey), total, limit, offset };
  }

  async findById(id: string): Promise<Server | null> {
    const server = await this.servers.findById(id);
    return server && stripLicenseKey(server);
  }

  async listForScope(): Promise<Server[]> {
    return (await this.servers.findAllForScope()).map(stripLicenseKey);
  }

  activate(id: string): Promise<{ activated: boolean }> {
    return this.servers.activateGated(id, (current, manager) =>
      this.limits.assertBelow("servers.max", current, manager),
    );
  }

  async getOrThrow(id: string): Promise<Server> {
    const server = await this.servers.findById(id);
    if (!server) throw new NotFoundException("Server not found");
    return stripLicenseKey(server);
  }

  async getContentCapabilities(id: string): Promise<ServerContentCapabilityResponse> {
    const server = await this.servers.findById(id);
    if (!server) throw new NotFoundException("Server not found");
    const targetMinecraftVersion = server.minecraftVersion ?? server.declaredMinecraftVersion ?? null;
    if (server.contentCapabilities)
      return {
        source: "server",
        targetMinecraftVersion,
        catalog: server.contentCapabilities,
      };
    return {
      source: "pinned",
      targetMinecraftVersion,
      catalog: pinnedPaper1214Catalog(),
    };
  }

  async getNpcCapabilities(id: string): Promise<ServerNpcCapabilityResponse> {
    const server = await this.servers.findById(id);
    if (!server) throw new NotFoundException("Server not found");
    const targetMinecraftVersion = server.minecraftVersion ?? server.declaredMinecraftVersion ?? null;
    if (server.npcCapabilities)
      return {
        source: "server",
        targetMinecraftVersion,
        catalog: server.npcCapabilities,
      };
    return {
      source: "pinned",
      targetMinecraftVersion,
      catalog: pinnedNpcCatalog(),
    };
  }

  async update(id: string, dto: UpdateServerDto): Promise<Server> {
    if (dto.active === true) {
      await this.activate(id);
    }
    const bedrockBefore =
      dto.bedrockSupport !== undefined ? (await this.servers.findById(id))?.bedrockSupport : undefined;
    if (
      dto.difficulty !== undefined ||
      dto.defaultGameMode !== undefined ||
      dto.gameRules !== undefined ||
      dto.operationalSettings !== undefined ||
      dto.bedrockSupport !== undefined
    ) {
      await this.serverSettings.updateServerAndSettings(id, dto);
    } else {
      // TypeORM answers a save carrying the non-column `expectedUpdatedAt` with a 500.
      const patch = { ...dto };
      delete patch.expectedUpdatedAt;
      const affected = await this.servers.applyPatch(id, patch);
      if (affected === 0) throw new NotFoundException("Server not found");
    }
    const updated = await this.getOrThrow(id);
    if (dto.active === false) this.announceUnreachable(updated);
    if (bedrockBefore !== undefined && bedrockBefore !== updated.bedrockSupport) {
      this.events.emit(BEDROCK_SUPPORT_CHANGED, {
        tenantId: updated.tenantId,
        serverId: updated.id,
        bedrockSupport: updated.bedrockSupport,
      } satisfies BedrockSupportChangedEvent);
    }
    return updated;
  }

  async setActive(id: string, active: boolean): Promise<Server> {
    const affected = await this.servers.setActive(id, active);
    if (affected === 0) throw new NotFoundException("Server not found");
    return this.getOrThrow(id);
  }

  async delete(id: string): Promise<void> {
    // Resolve through the seam FIRST: reads exclude soft-deleted rows, so this 404s on an
    // unknown id, a cross-tenant id, AND an already-removed one. `softDelete` on its own has
    // no `deleted_at IS NULL` guard — a second call would re-stamp the tombstone and report
    // affected=1, making DELETE answer 200 for a server that no longer exists.
    const server = await this.getOrThrow(id);
    await this.servers.softDeleteById(id);
    this.announceUnreachable(server);
    this.logger.warn(`Server ${id} soft-deleted (hidden, row retained)`);
  }
}

function stripLicenseKey(server: Server): Server {
  return { ...server, licenseKey: undefined, creationRequestId: undefined, creationPayloadHash: undefined };
}

function pinnedPaper1214Catalog(): ContentCapabilityCatalog {
  const properties = PAPER_1_21_4_PROPERTY_CATALOG.map((property) => ({
    ...property,
  }));
  const hash = createHash("sha256").update(JSON.stringify(properties)).digest("hex");
  return {
    schemaVersion: 1,
    minecraftVersion: "1.21.4",
    paperVersion: "pinned-baseline",
    hash,
    generatedAt: "2026-08-16T00:00:00.000Z",
    properties,
    registries: {},
    capabilities: [
      ...new Set(["theatron:content", "content:item-runtime-v1", "theatron:furniture", ...RUNTIME_ITEM_CAPABILITIES]),
    ]
      .sort(compareCodeUnits)
      .map((id) => ({
        id: id as NamespacedKey,
        version: runtimeItemCapabilityVersion(id),
        label: PINNED_CAPABILITY_LABELS[id] ?? id,
      })),
  };
}

const PINNED_CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  "theatron:backpack": "Backpack",
  "theatron:bedrock-breaking": "Bedrock breaking",
  "theatron:block": "Custom block",
  "theatron:charges": "Charges",
  "theatron:equipped-effects": "Equipped effects",
  "theatron:furniture": "Furniture",
  "theatron:repair-action": "Repair",
  "theatron:smelting": "Auto-smelting",
  "theatron:soulbound": "Soulbound",
  "theatron:tool-class": "Tool class",
  "theatron:vanilla-policy": "Vanilla rules",
};

function pinnedNpcCatalog(): NpcCapabilityCatalog {
  const properties = NPC_CAPABILITY_CATALOG.map((property) => ({
    ...npcDescriptorWithRuntimeSupport(property),
    ...(property.entityTypes ? { entityTypes: [...property.entityTypes] } : {}),
  }));
  const entityTypes = [...PINNED_NPC_ENTITY_TYPES];
  const entityTypeDescriptors = NPC_ENTITY_TYPE_CATALOG.map((descriptor) => ({
    ...descriptor,
    aliases: [...descriptor.aliases],
    capabilities: {
      ...descriptor.capabilities,
      families: [...descriptor.capabilities.families],
      equipmentSlots: [...descriptor.capabilities.equipmentSlots],
      combat: [...descriptor.capabilities.combat],
      genericPropertyKeys: [...descriptor.capabilities.genericPropertyKeys],
    },
    runtime: { ...descriptor.runtime },
  }));
  const capabilities = [...new Set(properties.map((property) => property.sourceCapability))]
    .sort(compareCodeUnits)
    .map((id) => ({
      id,
      version: 1,
      available: false,
      reason: "Availability not reported by the server yet.",
    }));
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        entityTypeCatalogVersion: NPC_ENTITY_TYPE_CATALOG_VERSION,
        entityTypeCatalogHash: NPC_ENTITY_TYPE_CATALOG_HASH,
        entityTypeDescriptors,
        entityTypes,
        properties,
        capabilities,
      }),
    )
    .digest("hex");
  return {
    schemaVersion: 1,
    minecraftVersion: "1.21.4",
    provider: "Citizens",
    providerVersion: "pinned-baseline",
    hash,
    generatedAt: "2026-08-17T00:00:00.000Z",
    entityTypeCatalogVersion: NPC_ENTITY_TYPE_CATALOG_VERSION,
    entityTypeCatalogHash: NPC_ENTITY_TYPE_CATALOG_HASH,
    entityTypeDescriptors,
    entityTypes,
    properties,
    registries: { "minecraft:entity_type": entityTypes },
    capabilities,
  };
}
