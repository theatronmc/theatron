import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { CHAPTER_LIBRARY_MAX_ENTRIES } from "@apeyron-engineering/shared-types";
import { xactLock } from "../../../shared/advisory-lock.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { LibraryChapter } from "../entities/library-chapter.entity.ts";

export type LibraryChapterInput = Pick<
  LibraryChapter,
  "label" | "pageCount" | "requirements" | "document" | "contentSha256"
>;

@Injectable()
export class LibraryChapterRepository extends TenantScopedRepository<LibraryChapter> {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
  ) {
    super(dataSource.getRepository(LibraryChapter), tenantCtx);
  }

  /** The tenant's library without its documents, newest first. */
  list(): Promise<LibraryChapter[]> {
    return this.find({
      select: { id: true, tenantId: true, label: true, pageCount: true, requirements: true, createdAt: true },
      order: { createdAt: "DESC", id: "ASC" },
    });
  }

  findById(id: string): Promise<LibraryChapter | null> {
    return this.findOneBy({ id });
  }

  /**
   * Adds a chapter document, or finds the entry that already holds the same one. The count runs
   * under a per-tenant lock, so two concurrent exports cannot both pass the library's limit.
   */
  add(input: LibraryChapterInput): Promise<{ entry: LibraryChapter; created: boolean }> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      await xactLock(manager, `library-chapters:${tenantId}`);
      const existing = await manager.findOneBy(LibraryChapter, { tenantId, contentSha256: input.contentSha256 });
      if (existing) return { entry: existing, created: false };
      if ((await manager.countBy(LibraryChapter, { tenantId })) >= CHAPTER_LIBRARY_MAX_ENTRIES)
        throw new ConflictException({
          code: "library.full",
          message: `The library can hold at most ${CHAPTER_LIBRARY_MAX_ENTRIES} chapters.`,
        });
      return {
        entry: await manager.save(LibraryChapter, manager.create(LibraryChapter, { ...input, tenantId })),
        created: true,
      };
    });
  }

  /** Removes an entry; the number removed (0 when the id is not the tenant's). */
  remove(id: string): Promise<number> {
    return this.delete({ id });
  }
}
