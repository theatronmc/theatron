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
import { ServerInstallation } from "./server-installation.entity.ts";

@Entity("installation_proof_nonces")
@Index("IDX_installation_proof_nonces_tenant", ["tenantId"])
@Index("UQ_installation_proof_nonces_installation_nonce", ["installationId", "nonce"], {
  unique: true,
})
export class InstallationProofNonce {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "installation_id", type: "uuid" })
  installationId: string;

  @ManyToOne(() => ServerInstallation, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "installation_id", referencedColumnName: "id" },
  ])
  installation: Relation<ServerInstallation>;

  @Column({ type: "varchar", length: 96 })
  nonce: string;

  @Column({ name: "expires_at", type: "timestamptz" })
  expiresAt: Date;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
