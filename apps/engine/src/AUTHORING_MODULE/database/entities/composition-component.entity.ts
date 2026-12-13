import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("composition_components")
@Index("IDX_composition_components_tenant", ["tenantId"])
@Index("IDX_composition_components_composition", ["compositionId"])
@Index("UQ_composition_components_composition_key", ["compositionId", "key"], { unique: true })
@Index("UQ_composition_components_one_flow_book", ["compositionId"], {
  unique: true,
  where: `"kind" = 'flow-book'`,
})
export class CompositionComponent {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "composition_id", type: "uuid" })
  compositionId: string;

  @Column({ type: "varchar", length: 64 })
  kind: string;

  @Column({ type: "varchar", length: 129 })
  key: string;

  @Column({ type: "varchar", length: 160 })
  label: string;

  @Column({ name: "schema_version", type: "int", default: 1 })
  schemaVersion: number;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  body: Record<string, unknown>;

  @Column({ name: "authoring_metadata", type: "jsonb", default: () => "'{}'::jsonb" })
  authoringMetadata: Record<string, unknown>;

  @Column({ name: "lock_version", type: "int", default: 1 })
  lockVersion: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt: Date | null;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition>;
}
