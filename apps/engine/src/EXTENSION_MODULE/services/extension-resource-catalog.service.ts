import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { extensionStandardSchema } from "@apeyron-engineering/shared-types/extensions";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { ExtensionResourceRegistry } from "../../CORE_MODULE/services/extension-resource.registry.ts";
import type { ExtensionResourceCatalogQuery } from "../dtos/extension-resource-catalog.dto.ts";

@Injectable()
export class ExtensionResourceCatalogService {
  constructor(
    private readonly servers: ServerRepository,
    private readonly resources: ExtensionResourceRegistry,
  ) {}

  async list(serverId: string, kind: string, query: ExtensionResourceCatalogQuery) {
    await this.requireServer(serverId, kind);
    const page = await this.resources.catalog(serverId, kind, query.search, query.cursor);
    if (!page) throw new NotFoundException("Resource catalog unavailable");
    return page;
  }
  async names(serverId: string, kind: string, keys: string[]) {
    await this.requireServer(serverId, kind);
    const names = await this.resources.names(serverId, kind, keys);
    if (!names) throw new NotFoundException("Resource catalog unavailable");
    return names;
  }

  private async requireServer(serverId: string, kind: string) {
    if (kind.length > 128 || !new RegExp(extensionStandardSchema.$defs.entry.properties.id.pattern).test(kind))
      throw new BadRequestException("Invalid resource kind");
    const server = await this.servers.findById(serverId);
    if (!server) throw new NotFoundException("Server not found");
  }
}
