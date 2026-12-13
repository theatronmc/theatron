import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, QueryFailedError } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";

@Injectable()
export class ServerCompositionRepository extends TenantScopedRepository<ServerComposition> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ServerComposition), tenantCtx);
  }

  findById(id: string): Promise<ServerComposition | null> {
    return this.findOneBy({ id });
  }

  findByServerId(serverId: string): Promise<ServerComposition | null> {
    return this.findOneBy({ serverId });
  }

  async createForServerId(serverId: string): Promise<ServerComposition> {
    try {
      return await this.save({ serverId });
    } catch (error) {
      if (isPostgresError(error, "23503") || isPostgresError(error, "23505")) {
        throw new NotFoundException("Server not found");
      }
      throw error;
    }
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && (error.driverError as { code?: string }).code === code;
}
