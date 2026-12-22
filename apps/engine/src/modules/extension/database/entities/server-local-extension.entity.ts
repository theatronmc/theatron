import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type {
  ExtensionBlockedReason,
  ExtensionManifest,
  ExtensionProviderIssue,
  LocalExtensionRefusedReason,
  LocalExtensionState,
} from "@apeyron-engineering/shared-types/extensions";

@Entity("server_local_extensions")
@Index("UQ_server_local_extensions_identity", ["tenantId", "serverId", "extensionId"], { unique: true })
export class ServerLocalExtension {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ type: "uuid", name: "tenant_id" }) tenantId: string;
  @Column({ type: "uuid", name: "server_id" }) serverId: string;
  @Column({ type: "varchar", length: 128, name: "extension_id" }) extensionId: string;
  @Column({ type: "varchar", length: 20, nullable: true }) version: string | null;
  @Column({ type: "jsonb", nullable: true }) manifest: ExtensionManifest | null;
  @Column({ type: "char", length: 64, name: "manifest_sha256", nullable: true }) manifestSha256: string | null;
  @Column({ type: "char", length: 64, name: "artifact_sha256", nullable: true }) artifactSha256: string | null;
  @Column({ type: "varchar", length: 16 }) state: LocalExtensionState;
  @Column({ type: "varchar", length: 32, nullable: true }) reason:
    ExtensionBlockedReason | LocalExtensionRefusedReason | null;
  @Column({ type: "jsonb", default: () => "'{}'::jsonb" }) details: {
    providerIssues?: ExtensionProviderIssue[];
    skippedGraphs?: string[];
    /** The entries a row last named, kept once its manifest is gone so Flow Check can still name the extension. */
    entryIds?: string[];
  };
  @Column({ type: "timestamptz", name: "reported_at" }) reportedAt: Date;
}
