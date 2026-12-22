import { Injectable, NotFoundException } from "@nestjs/common";
import {
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  RUNTIME_MODULE_PLAN_CAPABILITIES,
  type ContentCapabilityCatalog,
  type NpcCapabilityCatalog,
} from "@apeyron-engineering/shared-types";
import { ServerService } from "engine/modules/core";
import { RuntimeHostCapabilitiesRegistry } from "./runtime-host-capabilities.registry.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export type RuntimeCapabilityPreflightStatus = "compatible" | "missing_capabilities" | "unknown";

export interface RuntimeCapabilityPreflightResult {
  status: RuntimeCapabilityPreflightStatus;
  requiredCapabilities: string[];
  missingCapabilities: Array<{
    key: string;
    label: string;
    message: string;
  }>;
  catalog: {
    status: "fresh" | "absent_or_stale";
  };
}

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1_000;
const MODULE_PLAN_CAPABILITIES = new Set<string>(RUNTIME_MODULE_PLAN_CAPABILITIES);

@Injectable()
export class RuntimeCapabilityPreflightService {
  constructor(
    private readonly servers: ServerService,
    private readonly hosts: RuntimeHostCapabilitiesRegistry,
  ) {}

  async check(serverId: string, requiredCapabilities: string[]): Promise<RuntimeCapabilityPreflightResult> {
    const required = [...new Set(requiredCapabilities)].sort(compareCodeUnits);
    if (required.length === 0) {
      return compatible(required, "absent_or_stale");
    }

    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");

    const catalogs = [server.contentCapabilities, server.npcCapabilities].filter(
      (catalog): catalog is ContentCapabilityCatalog | NpcCapabilityCatalog => Boolean(catalog),
    );
    const freshCatalogs = catalogs.filter(isFreshCatalog);
    const host = required.includes(EXTENSION_GRAPH_RUNTIME_CAPABILITY) ? await this.hosts.current(serverId) : null;
    const available = new Set(freshCatalogs.flatMap(capabilityIds));
    const known = (capability: string) =>
      MODULE_PLAN_CAPABILITIES.has(capability) ||
      (capability === EXTENSION_GRAPH_RUNTIME_CAPABILITY ? host !== null : freshCatalogs.length > 0);
    const present = (capability: string) =>
      capability === EXTENSION_GRAPH_RUNTIME_CAPABILITY
        ? host?.has(capability) === true
        : isAvailable(available, capability);
    const missing = required
      .filter((capability) => !MODULE_PLAN_CAPABILITIES.has(capability))
      .filter((capability) => known(capability) && !present(capability))
      .map((capability) => {
        const label = capabilityLabel(capability);
        return {
          key: capability,
          label,
          message: `The server does not have the "${label}" feature.`,
        };
      });

    if (missing.length === 0) {
      if (required.some((capability) => !known(capability)))
        return {
          status: "unknown",
          requiredCapabilities: required,
          missingCapabilities: [],
          catalog: { status: "absent_or_stale" },
        };
      return compatible(required, host !== null || freshCatalogs.length > 0 ? "fresh" : "absent_or_stale");
    }
    return {
      status: "missing_capabilities",
      requiredCapabilities: required,
      missingCapabilities: missing,
      catalog: { status: "fresh" },
    };
  }
}

function compatible(
  requiredCapabilities: string[],
  catalogStatus: RuntimeCapabilityPreflightResult["catalog"]["status"],
): RuntimeCapabilityPreflightResult {
  return {
    status: "compatible",
    requiredCapabilities,
    missingCapabilities: [],
    catalog: { status: catalogStatus },
  };
}

function isFreshCatalog(catalog: ContentCapabilityCatalog | NpcCapabilityCatalog): boolean {
  const generatedAt = Date.parse(catalog.generatedAt);
  return Number.isFinite(generatedAt) && Date.now() - generatedAt <= STALE_AFTER_MS;
}

function capabilityIds(catalog: ContentCapabilityCatalog | NpcCapabilityCatalog): string[] {
  return catalog.capabilities
    .filter((capability) => !("available" in capability) || capability.available)
    .map((capability) => capability.id);
}

function isAvailable(available: Set<string>, required: string): boolean {
  if (available.has(required) || available.has(`theatron:${required}`)) return true;
  for (const capability of available) {
    if (capability.startsWith(`theatron:${required}.`)) return true;
  }
  return false;
}

function capabilityLabel(capability: string): string {
  const labels: Record<string, string> = {
    "flow:extensions-v1": "Extension rules",
    "content:furniture-beds-v1": "Furniture beds",
    effects: "Effects",
    gameplay: "Gameplay",
    inventory: "Inventory",
    marketplace: "Marketplace",
    mob: "Mobs",
    npc: "NPC",
    particles: "Particles",
    paste: "Paste structures",
    player: "Player",
    sound: "Sounds",
    teleport: "Teleport",
    world: "World",
  };
  return labels[capability] ?? capability.replaceAll("-", " ");
}
