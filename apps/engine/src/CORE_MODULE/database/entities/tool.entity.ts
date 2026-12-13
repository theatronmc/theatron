import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from "typeorm";
import { ServerTool } from "./server-tool.entity.ts";

/**
 * A capability the plugin implements — the catalog of what an NPC could be allowed to do
 * (`give_item`, `open_shop`, …). PLATFORM-LEVEL and read-only to tenants: the set is
 * whatever the deployed plugin build supports, so it is synced from the plugin, never
 * authored in the admin UI. A tenant grants one to a server by creating a `ServerTool`.
 *
 * No `tenantId`, and therefore no `TenantScopedRepository` — the platform catalog is the
 * same for everyone and carries nothing private.
 */
@Entity("tools")
@Index("UQ_tools_key", ["toolKey"], { unique: true })
export class Tool {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tool_key", type: "varchar", length: 120 })
  toolKey: string;

  /** Shown in the NPC tool picker. Falls back to `toolKey` when the sync sends none. */
  @Column({ type: "varchar", length: 255, nullable: true })
  description?: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @OneToMany(() => ServerTool, (st) => st.tool)
  serverTools: Relation<ServerTool>[];
}
