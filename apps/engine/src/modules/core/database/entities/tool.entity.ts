import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, type Relation } from "typeorm";
import type { ServerTool } from "./server-tool.entity.ts";

@Entity("tools")
@Index("UQ_tools_key", ["toolKey"], { unique: true })
export class Tool {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tool_key", type: "varchar", length: 120 })
  toolKey: string;

  @Column({ type: "varchar", length: 255, nullable: true })
  description?: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @OneToMany("ServerTool", (st: ServerTool) => st.tool)
  serverTools: Relation<ServerTool>[];
}
