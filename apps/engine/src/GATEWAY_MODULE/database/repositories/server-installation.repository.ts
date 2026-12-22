import { Injectable, UnauthorizedException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EnrollmentFailureReason } from "@apeyron-engineering/shared-types";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { InstallationEnrollmentToken } from "../entities/installation-enrollment-token.entity.ts";
import { ServerInstallation, type ServerInstallationCertificate } from "../entities/server-installation.entity.ts";
import { InstallationProofNonce } from "../entities/installation-proof-nonce.entity.ts";

export interface InstallationProofNonceReplay {
  code: "23505";
}

/** A 401 for a token that names a server, so the refusal can be recorded on it after rollback. */
export class EnrollmentRefusedError extends UnauthorizedException {
  constructor(
    message: string,
    readonly refusal: { tenantId: string; serverId: string; reason: EnrollmentFailureReason },
  ) {
    super(message);
  }
}

@Injectable()
export class ServerInstallationRepository extends TenantScopedRepository<ServerInstallation> {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
  ) {
    super(dataSource.getRepository(ServerInstallation), tenantCtx);
  }

  listForServer(serverId: string): Promise<ServerInstallation[]> {
    return this.find({
      where: { serverId },
      order: { createdAt: "DESC" },
    });
  }

  activeForServer(serverId: string): Promise<ServerInstallation | null> {
    return this.findOne({
      where: { serverId, status: "active" },
    });
  }

  /**
   * Public plugin enrollment has no tenant frame yet: the one-shot token is the only input
   * that tells us which tenant/server is being claimed. This is therefore the named
   * cross-tenant escape hatch for the transaction, and every follow-up write uses the
   * tenant/server read from the locked token row.
   */
  enrollWithTokenAcrossTenants(input: {
    enrollmentRequestId: string;
    tokenHash: string;
    proofPublicKeyPem: string;
    proofKeyFingerprint: string;
    wrappingPublicKeyPem: string;
    wrappingKeyFingerprint: string;
  }): Promise<ServerInstallation> {
    return this.dataSource.transaction(async (manager) => {
      const token = await manager
        .getRepository(InstallationEnrollmentToken)
        .createQueryBuilder("token")
        .setLock("pessimistic_write")
        .where("token.tokenHash = :tokenHash", { tokenHash: input.tokenHash })
        .getOne();

      if (!token) throw new UnauthorizedException("Enrollment token not found.");
      const installationRepo = manager.getRepository(ServerInstallation);
      if (token.consumedAt) {
        const existing = await installationRepo.findOne({
          where: {
            tenantId: token.tenantId,
            serverId: token.serverId,
            status: "active",
            enrollmentRequestId: input.enrollmentRequestId,
            proofKeyFingerprint: input.proofKeyFingerprint,
            wrappingKeyFingerprint: input.wrappingKeyFingerprint,
          },
        });
        if (existing) return existing;
        throw refused(token, "used", "Enrollment token already used.");
      }
      if (token.revokedAt) {
        throw refused(token, "revoked", "Enrollment token was replaced.");
      }
      if (token.expiresAt.getTime() <= Date.now()) {
        throw refused(token, "expired", "Enrollment token expired.");
      }

      // Match session-open lock order: parent server before installation rows. This
      // also serializes concurrent enrollment tokens for the same physical runtime.
      const server = await manager
        .getRepository(Server)
        .createQueryBuilder("server")
        .where("server.id = :id AND server.tenantId = :tenantId", { id: token.serverId, tenantId: token.tenantId })
        .setLock("pessimistic_write")
        .getOne();
      if (!server || !server.active) {
        throw new UnauthorizedException("Enrollment token is not valid for an active server.");
      }

      const issuedAt = new Date();
      await installationRepo.update(
        {
          tenantId: token.tenantId,
          serverId: token.serverId,
          status: "active",
        },
        { status: "superseded", supersededAt: issuedAt },
      );
      const installation = installationRepo.create({
        enrollmentRequestId: input.enrollmentRequestId,
        tenantId: token.tenantId,
        serverId: token.serverId,
        status: "active",
        proofPublicKeyPem: input.proofPublicKeyPem,
        proofKeyFingerprint: input.proofKeyFingerprint,
        wrappingPublicKeyPem: input.wrappingPublicKeyPem,
        wrappingKeyFingerprint: input.wrappingKeyFingerprint,
        certificate: {} as ServerInstallationCertificate,
        supersededAt: null,
        createdAt: issuedAt,
      });
      const saved = await installationRepo.save(installation);
      const certificate: ServerInstallationCertificate = {
        v: 1,
        installationId: saved.id,
        tenantId: saved.tenantId,
        serverId: saved.serverId,
        proofKeyFingerprint: saved.proofKeyFingerprint,
        wrappingKeyFingerprint: saved.wrappingKeyFingerprint,
        issuedAt: issuedAt.toISOString(),
      };
      await installationRepo.update({ id: saved.id }, { certificate });
      await manager.getRepository(InstallationEnrollmentToken).update({ id: token.id }, { consumedAt: new Date() });
      await manager
        .getRepository(Server)
        .update({ id: server.id }, { lastEnrollmentFailure: null, lastEnrollmentFailureAt: null });

      return { ...saved, certificate };
    });
  }

  /** Outside the enrollment transaction on purpose: the refusal rolled that one back. */
  async recordEnrollmentFailureAcrossTenants(refusal: EnrollmentRefusedError["refusal"]): Promise<void> {
    await this.dataSource
      .getRepository(Server)
      .update(
        { id: refusal.serverId, tenantId: refusal.tenantId },
        { lastEnrollmentFailure: refusal.reason, lastEnrollmentFailureAt: new Date() },
      );
  }

  /**
   * Server-token auth is outside `/api/tenants`; the JWT claim is the selector, then the
   * active installation row must match the same tenant/server/fingerprint exactly.
   */
  findActiveForProofAcrossTenants(input: {
    tenantId: string;
    serverId: string;
    installationId: string;
    proofKeyFingerprint: string;
  }): Promise<ServerInstallation | null> {
    return this.dataSource.getRepository(ServerInstallation).findOne({
      where: {
        id: input.installationId,
        tenantId: input.tenantId,
        serverId: input.serverId,
        proofKeyFingerprint: input.proofKeyFingerprint,
        status: "active",
      },
    });
  }

  /** Same server-token surface as proof verification: tenant id comes from the verified row. */
  async recordProofNonceAcrossTenants(input: {
    tenantId: string;
    installationId: string;
    nonce: string;
    expiresAt: Date;
  }): Promise<InstallationProofNonce> {
    const repo = this.dataSource.getRepository(InstallationProofNonce);
    return this.dataSource.transaction(async (manager) => {
      await manager
        .getRepository(InstallationProofNonce)
        .createQueryBuilder()
        .delete()
        .where("expires_at <= :now", { now: new Date() })
        .execute();
      return manager.getRepository(InstallationProofNonce).save(repo.create(input));
    });
  }
}

function refused(
  token: Pick<InstallationEnrollmentToken, "tenantId" | "serverId">,
  reason: EnrollmentFailureReason,
  message: string,
): EnrollmentRefusedError {
  return new EnrollmentRefusedError(message, { tenantId: token.tenantId, serverId: token.serverId, reason });
}
