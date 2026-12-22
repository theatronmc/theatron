import { Column, CreateDateColumn, Entity, Index } from "typeorm";
import { ServerScoped } from "./server-scoped.base.ts";

@Entity("installation_enrollment_tokens")
@Index("IDX_installation_enrollment_tokens_tenant", ["tenantId"])
@Index("IDX_installation_enrollment_tokens_server_created", ["serverId", "createdAt"])
@Index("UQ_installation_enrollment_tokens_hash", ["tokenHash"], { unique: true })
export class InstallationEnrollmentToken extends ServerScoped {
  @Column({ name: "token_hash", type: "char", length: 64 })
  tokenHash: string;

  @Column({ name: "expires_at", type: "timestamptz" })
  expiresAt: Date;

  @Column({ name: "consumed_at", type: "timestamptz", nullable: true })
  consumedAt?: Date | null;

  @Column({ name: "revoked_at", type: "timestamptz", nullable: true })
  revokedAt?: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
