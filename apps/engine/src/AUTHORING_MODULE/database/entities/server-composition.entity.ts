import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from "typeorm";
import { Server } from "../../../CORE_MODULE/database/entities/server.entity.ts";

@Entity("server_compositions")
@Index("IDX_server_compositions_tenant", ["tenantId"])
@Index("UQ_server_compositions_server", ["serverId"], { unique: true })
@Index("UQ_server_compositions_tenant_id_pair", ["tenantId", "id"], { unique: true })
export class ServerComposition {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId: string;

  @Column({ name: "server_id", type: "uuid" })
  serverId: string;

  @Column({ name: "story_namespace", type: "uuid", default: () => "gen_random_uuid()" })
  storyNamespace: string;

  @OneToOne(() => Server, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "tenant_id", referencedColumnName: "tenantId" },
    { name: "server_id", referencedColumnName: "id" },
  ])
  server: Relation<Server>;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
