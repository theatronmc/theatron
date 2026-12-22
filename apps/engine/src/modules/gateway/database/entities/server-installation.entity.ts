import { Column, CreateDateColumn, Entity, Index } from "typeorm";
import { ServerScoped } from "./server-scoped.base.ts";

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
export class ServerInstallation extends ServerScoped {
  @Column({ name: "enrollment_request_id", type: "uuid", nullable: true })
  enrollmentRequestId?: string | null;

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
