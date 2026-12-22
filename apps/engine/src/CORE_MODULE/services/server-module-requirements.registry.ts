import { Injectable } from "@nestjs/common";
import type { ExtensionDependencyLock } from "@apeyron-engineering/shared-types/extensions";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";

type ContractPins = ExtensionDependencyLock["modules"];
type RequirementsProvider = (serverId: string) => Promise<ContractPins>;

/** Module registration only. Every lookup reads current tenant-owned durable state. */
@Injectable()
export class ServerModuleRequirementsRegistry {
  private readonly providers = new Map<string, RequirementsProvider>();
  constructor(private readonly context: TenantContextService) {}

  register(owner: string, provider: RequirementsProvider): () => void {
    if (this.providers.has(owner)) throw new Error(`Duplicate module requirements provider: ${owner}`);
    this.providers.set(owner, provider);
    return () => {
      if (this.providers.get(owner) === provider) this.providers.delete(owner);
    };
  }

  async extensionContracts(serverId: string): Promise<ContractPins> {
    this.context.requireTenantId();
    const contributions = await Promise.all(
      [...this.providers].sort(([a], [b]) => a.localeCompare(b)).map(([, provider]) => provider(serverId)),
    );
    const pins = new Map<string, ContractPins[number]>();
    for (const contribution of contributions) {
      if (contribution.length > 128) throw new Error("Module contract requirements exceed the installation bound");
      for (const pin of contribution) pins.set(`${pin.id}@${pin.version}`, { ...pin });
    }
    if (pins.size > 128) throw new Error("Combined module contract requirements exceed the installation bound");
    return [...pins.values()].sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  }
}
