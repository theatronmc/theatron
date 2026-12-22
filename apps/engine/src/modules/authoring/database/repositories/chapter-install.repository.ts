import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In, IsNull, QueryFailedError, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import {
  CONTENT_KIND,
  FLOW_BOOK_MAX_CHAPTERS,
  FLOW_BOOK_MAX_ALL_PAGES,
  installChapter,
  type ChapterInstall,
  type FlowBookBody,
  type PortableChapterDocument,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { lockAuthoringComposition } from "./authoring-composition-lock.ts";
import { FLOW_BOOK_KEY, advancedKeys, assertFlowBookIntegrity, requireFlowBookBody } from "./flow-book-state.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

/**
 * Lands a portable chapter in a server's Flow Book (Sprint 153, ADR-0118 §6) as one transaction
 * under the fence the save unit takes: the chapter and its pages appended to the book, each page a
 * new `flow-page` component, the variables the pages use created unless the server already holds
 * the same one — every body validated by its kind — and the book's integrity, references included,
 * checked before commit. A save unit is one change an editor makes; an install is its own unit,
 * which is why it is not a save-unit type.
 */
@Injectable()
export class ChapterInstallRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly kinds: ContentKindRegistry,
    private readonly modules: ModuleRegistry,
  ) {}

  async install(compositionId: string, document: PortableChapterDocument): Promise<ChapterInstall> {
    try {
      return await this.dataSource.transaction((manager) => this.installIn(manager, compositionId, document));
    } catch (error) {
      // A component created outside the fence can take one of the keys between the read and the write.
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === "23505")
        throw new ConflictException({
          code: "install.conflict",
          message: "Another change just used the same keys. Try again.",
        });
      throw error;
    }
  }

  private async installIn(
    manager: EntityManager,
    compositionId: string,
    document: PortableChapterDocument,
  ): Promise<ChapterInstall> {
    const tenantId = this.tenantContext.requireTenantId();
    await lockAuthoringComposition(manager, tenantId, compositionId);
    const live = await manager.find(CompositionComponent, {
      where: {
        tenantId,
        compositionId,
        kind: In([CONTENT_KIND.FLOW_BOOK, CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
        deletedAt: IsNull(),
      },
    });
    // A key once used stays taken, deleted rows included — the save unit's rule too.
    const usedKeys = new Set(
      (
        await manager.find(CompositionComponent, {
          where: { tenantId, compositionId },
          withDeleted: true,
          select: { id: true, key: true },
        })
      ).map((row) => row.key),
    );
    const book = live.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK) ?? null;
    if (!book && usedKeys.has(FLOW_BOOK_KEY))
      throw new ConflictException({
        code: "install.flow-book-retired",
        message: `A component with key "${FLOW_BOOK_KEY}" already exists in this Composition.`,
      });
    const storyResources = new Map(
      live
        .filter((row) => row.kind !== CONTENT_KIND.FLOW_BOOK)
        .map((row) => [row.key, { kind: row.kind, body: row.body }]),
    );

    const install = installChapter(document, { storyResources, usedKeys });
    const current: FlowBookBody = book ? requireFlowBookBody(book.body) : { schemaVersion: 1, chapters: [], pages: [] };
    const next: FlowBookBody = {
      ...current,
      chapters: [...current.chapters, install.chapter],
      pages: [...current.pages, ...install.pages.map((page) => page.entry)],
    };
    if (next.chapters.length > FLOW_BOOK_MAX_CHAPTERS || next.pages.length > FLOW_BOOK_MAX_ALL_PAGES)
      throw new ConflictException({
        code: "install.book-full",
        message: `The Flow Book can hold at most ${FLOW_BOOK_MAX_CHAPTERS} chapters and ${FLOW_BOOK_MAX_ALL_PAGES} pages.`,
      });

    // A copied Quest opens where the original did: in the advanced editor when latched there (ADR-0094).
    const metadata = install.advancedQuestKeys.length
      ? {
          ...book?.authoringMetadata,
          advancedQuestKeys: [...new Set([...advancedKeys(book), ...install.advancedQuestKeys])].sort(compareCodeUnits),
        }
      : (book?.authoringMetadata ?? {});
    if (book) {
      const updated = await manager.update(
        CompositionComponent,
        { id: book.id, tenantId, compositionId, lockVersion: book.lockVersion, deletedAt: IsNull() },
        {
          body: this.kinds.validate(CONTENT_KIND.FLOW_BOOK, next),
          authoringMetadata: metadata,
          lockVersion: () => `"lock_version" + 1`,
        } as QueryDeepPartialEntity<CompositionComponent>,
      );
      if (!updated.affected)
        throw new ConflictException({
          code: "install.conflict",
          message: "The Flow Book changed during the install. Try again.",
        });
    } else {
      await this.create(
        manager,
        tenantId,
        compositionId,
        CONTENT_KIND.FLOW_BOOK,
        FLOW_BOOK_KEY,
        "Flow Book",
        next,
        metadata,
      );
    }
    for (const page of install.pages)
      await this.create(
        manager,
        tenantId,
        compositionId,
        CONTENT_KIND.FLOW_PAGE,
        `flow-page:${page.entry.id}`,
        page.entry.label,
        page.body,
        page.authoringMetadata,
      );
    for (const variable of install.variables) {
      const provenance = variable.generatedByObjective ? { generatedByObjective: variable.generatedByObjective } : {};
      await this.create(
        manager,
        tenantId,
        compositionId,
        CONTENT_KIND.VARIABLE,
        variable.key,
        variable.label,
        variable.body,
        provenance,
      );
    }

    await assertFlowBookIntegrity(manager, this.kinds, this.modules, tenantId, compositionId, true);
    return install;
  }

  private create(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    kind: string,
    key: string,
    label: string,
    body: object,
    authoringMetadata: Record<string, unknown> = {},
  ): Promise<CompositionComponent> {
    return manager.save(
      CompositionComponent,
      manager.create(CompositionComponent, {
        tenantId,
        compositionId,
        kind,
        key,
        label,
        body: this.kinds.validate(kind, body),
        authoringMetadata,
        schemaVersion: this.kinds.get(kind).schemaVersion,
        lockVersion: 1,
      }),
    );
  }
}
