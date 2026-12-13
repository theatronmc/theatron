import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { FlowPageExtensionCatalog } from "@apeyron-engineering/shared-types";

/** Where a page of the catalog resumes: the selection it was read under and the last entry seen. */
export interface FlowPageExtensionCatalogQuery {
  expectedLockDigest?: string;
  cursor?: string;
  /** Only these entries, those the server offers as page nodes, whichever extension provides them. */
  entryIds?: readonly string[];
}

/** The extension entries a server offers as Flow Page nodes; the Extension module provides them. */
export interface FlowPageExtensionCatalogProvider {
  catalog(
    serverId: string,
    query: FlowPageExtensionCatalogQuery,
  ): Promise<FlowPageExtensionCatalog>;
}

/** Module boundary: Extension owns the entries and their selection; Authoring serves the route. */
@Injectable()
export class FlowPageExtensionCatalogRegistry {
  private provider?: FlowPageExtensionCatalogProvider;

  register(provider: FlowPageExtensionCatalogProvider): () => void {
    if (this.provider)
      throw new Error("Flow page extension catalog already registered");
    this.provider = provider;
    return () => {
      if (this.provider === provider) this.provider = undefined;
    };
  }

  catalog(serverId: string, query: FlowPageExtensionCatalogQuery) {
    if (!this.provider)
      throw new ServiceUnavailableException("Extension catalog unavailable.");
    return this.provider.catalog(serverId, query);
  }
}
