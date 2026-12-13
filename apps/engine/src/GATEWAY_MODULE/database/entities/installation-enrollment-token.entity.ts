import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";

@Entity("installation_enrollment_tokens")
@Index("IDX_installation_enrollment_tokens_tenant", ["tenantId"])
@Index("IDX_installation_enrollment_tokens_server_created", ["serverId", "createdAt"])
@Index("UQ_installation_enrollment_tokens_hash", ["tokenHash"], { unique: true })
export class InstallationEnrollmentToken {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @ManyToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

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
