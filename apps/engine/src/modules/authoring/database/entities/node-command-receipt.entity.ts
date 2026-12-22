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
import type { PageNodeCommandResult, PageNodeCommandBatchResult } from "@apeyron-engineering/shared-types";
import { ServerComposition } from "./server-composition.entity.ts";

@Entity("node_command_receipts")
@Index("UQ_node_commands_request", ["tenantId", "compositionId", "requestId"], { unique: true })
export class NodeCommandReceipt {
  @PrimaryGeneratedColumn("uuid") id: string;
  @Column({ name: "tenant_id", type: "uuid" }) tenantId: string;
  @Column({ name: "composition_id", type: "uuid" }) compositionId: string;
  @Column({ name: "request_id", type: "uuid" }) requestId: string;
  @Column({ name: "request_hash", type: "varchar", length: 64 }) requestHash: string;
  @Column({ type: "jsonb" }) result: PageNodeCommandResult | PageNodeCommandBatchResult;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;

  @ManyToOne(() => ServerComposition, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "composition_id", referencedColumnName: "id" },
  ])
  composition: Relation<ServerComposition>;
}
