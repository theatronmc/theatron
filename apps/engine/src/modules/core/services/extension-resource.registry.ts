import type { EntityManager } from "typeorm";
import {
  extensionStandardSchema,
  type ExtensionResourceCatalog,
  type ExtensionResourceNames,
  type ExtensionResourceOption,
} from "@apeyron-engineering/shared-types/extensions";
import { Injectable } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export interface ExtensionResourceCatalogRequest {
  search?: string;
  after?: string;
  keys?: readonly string[];
  limit: number;
}
export interface ExtensionResourceProvider {
  resolve: (serverId: string, keys: string[]) => Promise<ReadonlySet<string>>;
  freeze?: (serverId: string, keys: string[], manager: EntityManager) => Promise<ReadonlyMap<string, string>>;
  /** Return at most limit rows, unique and ordered by exact ASCII key; never return resource bodies. */
  catalog?: (serverId: string, request: ExtensionResourceCatalogRequest) => Promise<readonly ExtensionResourceOption[]>;
}
const resourceKey = new RegExp(extensionStandardSchema.$defs.resourceKey.pattern);
const PAGE_SIZE = 30;

/** Trusted module seam. No request/tenant data survives lookup; unknown providers fail closed. */
@Injectable()
export class ExtensionResourceRegistry {
  private readonly providers = new Map<string, ExtensionResourceProvider>();
  constructor(private readonly context: TenantContextService) {}

  register(kind: string, provider: ExtensionResourceProvider): () => void {
    if (
      kind.length > 128 ||
      !new RegExp(extensionStandardSchema.$defs.entry.properties.id.pattern).test(kind) ||
      this.providers.has(kind)
    )
      throw new Error("Invalid or duplicate extension resource provider");
    this.providers.set(kind, provider);
    return () => {
      if (this.providers.get(kind) === provider) this.providers.delete(kind);
    };
  }

  async catalog(
    serverId: string,
    kind: string,
    search?: string,
    after?: string,
  ): Promise<ExtensionResourceCatalog | null> {
    this.context.requireTenantId();
    const rows = await this.catalogRows(serverId, kind, { search, after, limit: PAGE_SIZE + 1 });
    if (!rows) return null;
    const items = rows.slice(0, PAGE_SIZE).map((row) => ({ key: row.key, label: row.label }));
    return { kind, items, nextCursor: rows.length > PAGE_SIZE ? items.at(-1)!.key : null };
  }

  async names(serverId: string, kind: string, keys: string[]): Promise<ExtensionResourceNames | null> {
    this.context.requireTenantId();
    const unique = [...new Set(keys)].sort(compareCodeUnits);
    if (!unique.length || unique.length > 128 || unique.some((key) => !resourceKey.test(key)))
      throw new Error("Invalid extension resource name request");
    const rows = await this.catalogRows(serverId, kind, { keys: unique, limit: unique.length });
    return rows ? { kind, items: rows.map((row) => ({ key: row.key, label: row.label })) } : null;
  }

  private async catalogRows(serverId: string, kind: string, request: ExtensionResourceCatalogRequest) {
    const provider = this.providers.get(kind);
    if (!provider?.catalog) return null;
    const rows = await provider.catalog(serverId, request);
    if (this.providers.get(kind) !== provider) return null;
    const selected = request.keys && new Set(request.keys);
    if (
      rows.length > request.limit ||
      rows.some((row, index) => {
        const previousKey = rows[index - 1]?.key;
        return (
          typeof row.key !== "string" ||
          !resourceKey.test(row.key) ||
          typeof row.label !== "string" ||
          [...row.label].length < 1 ||
          [...row.label].length > 160 ||
          (previousKey && row.key <= previousKey) ||
          (request.after !== undefined && row.key <= request.after) ||
          (selected && !selected.has(row.key))
        );
      })
    )
      throw new Error("Invalid extension resource catalog contribution");
    return rows;
  }

  async available(serverId: string, kind: string, keys: string[]): Promise<ReadonlySet<string>> {
    this.context.requireTenantId();
    if (keys.length > 128) throw new Error("Extension reference lookup exceeds bound");
    const provider = this.providers.get(kind);
    if (!provider) return new Set();
    const available = await provider.resolve(serverId, [...new Set(keys)]);
    return new Set(keys.filter((key) => available.has(key)));
  }

  /** Advisory resolution alone cannot freeze publication identities. */
  async freeze(
    serverId: string,
    kind: string,
    keys: string[],
    manager: EntityManager,
  ): Promise<ReadonlyMap<string, string> | null> {
    this.context.requireTenantId();
    if (keys.length > 128) throw new Error("Extension reference freeze exceeds bound");
    const provider = this.providers.get(kind);
    if (!provider?.freeze) return null;
    const found = await provider.freeze(serverId, [...new Set(keys)].sort(compareCodeUnits), manager);
    return new Map(
      keys.filter((key) => /^[a-f0-9]{64}$/.test(found.get(key) ?? "")).map((key) => [key, found.get(key)!]),
    );
  }
}
