import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { LibraryChapter } from "engine/modules/authoring/database/entities/library-chapter.entity.ts";

@Injectable()
export class LibraryChapterRepository extends TenantScopedRepository<LibraryChapter> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(LibraryChapter), tenantCtx);
  }

  list(): Promise<LibraryChapter[]> {
    return this.find({
      select: { id: true, tenantId: true, label: true, pageCount: true, requirements: true, createdAt: true },
      order: { createdAt: "DESC", id: "ASC" },
    });
  }

  findById(id: string): Promise<LibraryChapter | null> {
    return this.findOneBy({ id });
  }

  remove(id: string): Promise<number> {
    return this.delete({ id });
  }
}
