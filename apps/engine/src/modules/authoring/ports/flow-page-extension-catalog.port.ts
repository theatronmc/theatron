import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { FlowPageExtensionCatalog } from "@apeyron-engineering/shared-types";

export interface FlowPageExtensionCatalogQuery {
  expectedLockDigest?: string;
  cursor?: string;
  entryIds?: readonly string[];
}

export interface FlowPageExtensionCatalogProvider {
  catalog(serverId: string, query: FlowPageExtensionCatalogQuery): Promise<FlowPageExtensionCatalog>;
}

@Injectable()
export class FlowPageExtensionCatalogRegistry {
  private provider?: FlowPageExtensionCatalogProvider;

  register(provider: FlowPageExtensionCatalogProvider): () => void {
    if (this.provider) throw new Error("Flow page extension catalog already registered");
    this.provider = provider;
    return () => {
      if (this.provider === provider) this.provider = undefined;
    };
  }

  catalog(serverId: string, query: FlowPageExtensionCatalogQuery) {
    if (!this.provider) throw new ServiceUnavailableException("Extension catalog unavailable.");
    return this.provider.catalog(serverId, query);
  }
}
