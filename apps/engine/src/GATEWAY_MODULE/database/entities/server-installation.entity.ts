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

export const SERVER_INSTALLATION_STATUSES = ["active", "superseded"] as const;
export type ServerInstallationStatus = (typeof SERVER_INSTALLATION_STATUSES)[number];

export interface ServerInstallationCertificate {
  v: 1;
  installationId: string;
  tenantId: string;
  serverId: string;
  proofKeyFingerprint: string;
  wrappingKeyFingerprint: string;
  issuedAt: string;
}

@Entity("server_installations")
@Index("IDX_server_installations_tenant", ["tenantId"])
@Index("IDX_server_installations_server", ["serverId"])
@Index("IDX_server_installations_proof_fingerprint", ["proofKeyFingerprint"])
@Index("UQ_server_installations_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class ServerInstallation {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "enrollment_request_id", type: "uuid", nullable: true })
  enrollmentRequestId?: string | null;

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

  @Column({ type: "varchar", length: 24, default: "active" })
  status: ServerInstallationStatus;

  @Column({ name: "proof_public_key_pem", type: "text" })
  proofPublicKeyPem: string;

  @Column({ name: "proof_key_fingerprint", type: "char", length: 64 })
  proofKeyFingerprint: string;

  @Column({ name: "wrapping_public_key_pem", type: "text" })
  wrappingPublicKeyPem: string;

  @Column({ name: "wrapping_key_fingerprint", type: "char", length: 64 })
  wrappingKeyFingerprint: string;

  @Column({ type: "jsonb" })
  certificate: ServerInstallationCertificate;

  @Column({ name: "superseded_at", type: "timestamptz", nullable: true })
  supersededAt?: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
