import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { AuthoringScenario } from "./authoring-scenario.entity.ts";

@Entity("scenario_versions")
@Index("IDX_scenario_versions_tenant", ["tenantId"])
@Index("IDX_scenario_versions_scenario", ["scenarioId"])
@Index("UQ_scenario_versions_tenant_id_pair", ["tenantId", "id"], { unique: true })
@Index("UQ_scenario_versions_scenario_version", ["scenarioId", "version"], { unique: true })
export class ScenarioVersion {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "scenario_id", type: "uuid" })
  scenarioId: string;

  @Column({ type: "varchar", length: 32 })
  version: string;

  @Column({ name: "content_hash", type: "char", length: 64 })
  contentHash: string;

  @Column({ name: "size_bytes", type: "bigint" })
  sizeBytes: string;

  @Column({ name: "required_capabilities", type: "jsonb", default: () => "'[]'::jsonb" })
  requiredCapabilities: string[];

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  manifest: Record<string, unknown>;

  @Column({ name: "published_at", type: "timestamptz", default: () => "now()" })
  publishedAt: Date;

  @ManyToOne(() => AuthoringScenario, { onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "scenario_id", referencedColumnName: "id" },
  ])
  scenario: Relation<AuthoringScenario>;
}
