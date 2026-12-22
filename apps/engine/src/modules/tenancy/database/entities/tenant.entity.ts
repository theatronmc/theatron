import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

@Entity("tenants")
@Index("IDX_tenants_created_at", ["createdAt"])
export class Tenant {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  name: string;

  // Index NAME is explicit and matches the migration. An unnamed `@Index({unique:true})`
  // gets a hashed TypeORM name, so the adopter's first `db:migration:generate` emits a
  // phantom drop/create pair against the hand-written `IDX_tenants_slug`.
  @Index("IDX_tenants_slug", { unique: true })
  @Column()
  slug: string;

  @Column({ default: true })
  active: boolean;

  @Column({ name: "server_file_changes_enabled", default: false })
  serverFileChangesEnabled: boolean;

  @Column({ name: "time_zone", default: "Europe/Rome" })
  timeZone: string;

  @Column({ name: "time_zone_changed_at", type: "timestamptz", nullable: true })
  timeZoneChangedAt: Date | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
