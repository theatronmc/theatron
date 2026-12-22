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

/**
 * Servers are the aggregate root of a tenant's world. Every method here reads and writes
 * through `ServerRepository`, which is on the tenant seam — so "another tenant's server"
 * is not a 403 anywhere in this file, it is simply not found.
 */
@Injectable()
export class ServerService {
  private readonly logger = new Logger(ServerService.name);

  constructor(
    private readonly servers: ServerRepository,
    @Inject(USAGE_POLICY) private readonly limits: UsagePolicy,
    private readonly events: EventEmitter2,
    private readonly serverSettings: ServerSettingsWriter,
  ) {}

  /** Tell the gateway (and any other listener) a server is now unreachable, so its live link
   *  is dropped. CORE states the fact; GATEWAY closes the socket (ADR-0035, server.events.ts). */
  private announceUnreachable(server: { id: string; tenantId: string }): void {
    this.events.emit(SERVER_DEACTIVATED, {
      tenantId: server.tenantId,
      serverId: server.id,
    } satisfies ServerDeactivatedEvent);
  }

  async create(dto: CreateServerDto): Promise<Server> {
    const data = {
      name: dto.name,
      // No REPORTED version at creation — the handshake fills `minecraftVersion` on first link
      // (ADR-0029). The operator's declared HINT is a separate column the amendment allows.
      declaredMinecraftVersion: dto.declaredMinecraftVersion ?? null,
      type: dto.type ?? ServerType.PRIVATE,
      aiEngineUrl: dto.aiEngineUrl ?? null,
      // Historical column. Current plugin linking uses Installation Enrollment tokens.
      licenseKey: null,
      active: true,
    };
    // Plan gate (ADR-0116 §5): `servers.max`, counted and checked under the tenant's limits
    // lock in the same transaction as the insert, so two parallel creates cannot both pass.
    // A Free tenant at its cap gets 402 and never mints a row; a platform operator bypasses
    // inside the limit service. This is the sole convergence point of every create route
    // (tenant-admin `POST /api/tenants/servers`, the launcher's retried creation with its
    // `creationRequestId`, and the operator's `POST /api/tenants/:id/servers`). Fixed field
    // order and normalized defaults make omitted defaults equivalent on a retry.
    const payloadHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const server = await this.servers.createGated(
      data,
      (current, manager) => this.limits.assertBelow("servers.max", current, manager),
      { requestId: dto.creationRequestId, payloadHash },
    );
    this.logger.log(`Server ${server.id} created`);
    // Stripped here too. The creation response is not a special case: it is logged,
    // cached and sat in devtools like any other.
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

  /**
   * The server list ordered by live-connection state — online, then offline, then
   * never-connected. The `onlineIds` come from the presence registry, which lives in
   * GATEWAY; that module calls this and passes them in, so CORE never learns where
   * "online" is decided.
   */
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

  /**
   * A server of the current workspace by id, `null` when it is missing, deleted or another
   * workspace's. Like every other read here, it carries neither the legacy credential nor the
   * creation receipt.
   */
  async findById(id: string): Promise<Server | null> {
    const server = await this.servers.findById(id);
    return server && stripLicenseKey(server);
  }

  /** Every server of the current workspace, in name order, without the legacy credential. */
  async listForScope(): Promise<Server[]> {
    return (await this.servers.findAllForScope()).map(stripLicenseKey);
  }

  /**
   * Activates an inactive server, counting the active servers under the workspace's `servers.max`
   * limit and the limits lock. A server that is already active is left alone and reported as not
   * activated; a workspace at its cap is refused.
   */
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
    // Activating counts against the tenant's active-server cap (ADR-0116 §5), but only on a
    // real inactive→active transition: re-affirming an already-active server is a no-op, and
    // deactivating is always free (it is how a Free tenant frees the slot to run another one).
    // The count and the flip happen under the tenant's limits lock; a platform operator
    // bypasses inside the limit service. This is the enforcement path — the
    // `PATCH /api/tenants/servers/:id { active }` route lands here, not on `setActive`.
    if (dto.active === true) {
      await this.activate(id);
    }
    // Read before the write so only a real change is announced; the listener replans, and a
    // replan is idempotent, so a race between two saves costs at most one redundant push.
    const bedrockBefore =
      dto.bedrockSupport !== undefined ? (await this.servers.findById(id))?.bedrockSupport : undefined;
    if (
      dto.difficulty !== undefined ||
      dto.defaultGameMode !== undefined ||
      dto.gameRules !== undefined ||
      dto.operationalSettings !== undefined ||
      // A Server Setting like the rules above: same form, same optimistic lock (ADR-0147 §1).
      dto.bedrockSupport !== undefined
    ) {
      await this.serverSettings.updateServerAndSettings(id, dto);
    } else {
      // `expectedUpdatedAt` guards the settings path only; it is not a column, and passing it on
      // made TypeORM answer a name-only save that carried it with a 500.
      const patch = { ...dto };
      delete patch.expectedUpdatedAt;
      const affected = await this.servers.applyPatch(id, patch);
      if (affected === 0) throw new NotFoundException("Server not found");
    }
    const updated = await this.getOrThrow(id);
    // A deactivation (via `PATCH { active:false }`) drops the live link — a suspended server
    // must not keep serving until its plugin next disconnects. Idempotent: closing an already
    // closed / absent session is a no-op in the gateway.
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

  /**
   * Suspends or resumes a server. Deactivating is the safe alternative to deleting: the
   * plugin can no longer link while operational state survives.
   */
  async setActive(id: string, active: boolean): Promise<Server> {
    const affected = await this.servers.setActive(id, active);
    if (affected === 0) throw new NotFoundException("Server not found");
    return this.getOrThrow(id);
  }

  /**
   * Soft delete. Stamps `deleted_at` (see `AddServerSoftDelete`): the row survives and its
   * children (players and tool grants) survive with it, hidden under the
   * parent — the `ON DELETE CASCADE` FKs never fire. Every read through the repository
   * auto-excludes it, so it leaves the fleet and the admin table at once. Because
   * a removed server cannot be selected by a fresh enrollment token. Still tenant-ADMIN
   * gated; a caller who only wants to pause a server should use `setActive(false)`.
   */
  async delete(id: string): Promise<void> {
    // Resolve through the seam FIRST: reads exclude soft-deleted rows, so this 404s on an
    // unknown id, a cross-tenant id, AND an already-removed one. `softDelete` on its own has
    // no `deleted_at IS NULL` guard — a second call would re-stamp the tombstone and report
    // affected=1, making DELETE answer 200 for a server that no longer exists.
    const server = await this.getOrThrow(id);
    await this.servers.softDeleteById(id);
    // A removed server is unreachable too — drop its live link.
    this.announceUnreachable(server);
    this.logger.warn(`Server ${id} soft-deleted (hidden, row retained)`);
  }
}

/** Never let the legacy credential — or the creation receipt — ride along on an ordinary read. */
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
    // What the Content module reports for itself: its module capabilities and every Item capability its runtime
    // contract accepts, each at the configuration version it accepts (furniture's profile is version 2). Retired ones
    // (theatron:placeable, theatron:mechanics) are never advertised.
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

/** English labels for the pinned fallback; live ContentCapabilityReporter labels are preserved as reported. */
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
