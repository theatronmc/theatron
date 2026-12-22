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
import { Server } from "./server.entity.ts";
import { Tool } from "./tool.entity.ts";

@Entity("server_tools")
@Index("IDX_server_tools_tenant", ["tenantId"])
@Index("UQ_server_tools_server_tool", ["serverId", "toolId"], { unique: true })
export class ServerTool {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "tool_id", type: "uuid" })
  toolId: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @ManyToOne(() => Server, (s) => s.tools, { onDelete: "CASCADE" })
  @JoinColumn({ name: "server_id" })
  server: Relation<Server>;

  @ManyToOne(() => Tool, (t) => t.serverTools, { onDelete: "CASCADE" })
  @JoinColumn({ name: "tool_id" })
  tool: Relation<Tool>;
}
