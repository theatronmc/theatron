import { Injectable } from "@nestjs/common";
import { DataSource, IsNull } from "typeorm";
import { InstallationEnrollmentToken } from "../entities/installation-enrollment-token.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

@Injectable()
export class InstallationEnrollmentTokenRepository extends TenantScopedRepository<InstallationEnrollmentToken> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(InstallationEnrollmentToken), tenantCtx);
  }

  latestForServer(serverId: string): Promise<InstallationEnrollmentToken | null> {
    return this.findOne({
      where: { serverId },
      order: { createdAt: "DESC" },
    });
  }

  revokePendingForServer(serverId: string, at: Date): Promise<number> {
    return this.update(
      { serverId, consumedAt: IsNull(), revokedAt: IsNull() },
      { revokedAt: at },
    );
  }

  createToken(input: {
    serverId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<InstallationEnrollmentToken> {
    return this.save({
      serverId: input.serverId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      consumedAt: null,
      revokedAt: null,
    });
  }
}
