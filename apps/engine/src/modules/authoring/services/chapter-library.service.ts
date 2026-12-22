import { Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  canonicalJson,
  exportChapter,
  type LibraryChapterDetail,
  type LibraryChapterSummary,
} from "@apeyron-engineering/shared-types";
import { FocusedAuthoringRepository } from "engine/modules/authoring/database/repositories/focused-authoring.repository.ts";
import { LibraryChapterRepository } from "engine/modules/authoring/database/repositories/library-chapter.repository.ts";
import { ServerCompositionRepository } from "engine/modules/authoring/database/repositories/server-composition.repository.ts";
import {
  advancedKeys,
  requireBookPageBody,
  requireFlowBookBody,
} from "engine/modules/authoring/database/repositories/flow-book-state.ts";
import type { LibraryChapter } from "engine/modules/authoring/database/entities/library-chapter.entity.ts";
import type { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";

/**
 * The tenant's chapter library (Sprint 153, ADR-0118 §6): chapters exported from its servers as
 * portable documents, listed, read and removed here, installed by `ChapterInstallService`.
 */
@Injectable()
export class ChapterLibraryService {
  constructor(
    private readonly library: LibraryChapterRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly rows: FocusedAuthoringRepository,
    private readonly kinds: ContentKindRegistry,
  ) {}

  async list(): Promise<LibraryChapterSummary[]> {
    return (await this.library.list()).map(summary);
  }

  async get(id: string): Promise<LibraryChapterDetail> {
    const entry = await this.library.findById(id);
    if (!entry) throw new NotFoundException("Chapter not found");
    return { ...summary(entry), document: entry.document };
  }

  /**
   * One of a server's Flow chapters as a library entry. Export refuses — naming each node — what
   * cannot travel: a node naming this server's own resources, a reference out of the chapter, a
   * Story value that belongs to the server. The same chapter exported twice is one entry.
   */
  async exportChapter(
    serverId: string,
    chapterId: string,
  ): Promise<{ entry: LibraryChapterSummary; created: boolean }> {
    const composition = await this.compositions.findByServerId(serverId);
    if (!composition) throw new NotFoundException("Chapter not found");
    const rows = await this.rows.readFlowBookContents(composition.id);
    const result = exportChapter(
      {
        book: rows.book ? requireFlowBookBody(this.stored(rows.book)) : { schemaVersion: 1, chapters: [], pages: [] },
        pages: rows.pages.map((row) => requireBookPageBody(this.stored(row))),
        storyResources: rows.storyResources.map((row) => ({
          key: row.key,
          kind: row.kind,
          label: row.label,
          body: this.stored(row),
        })),
        advancedQuestKeys: advancedKeys(rows.book),
        questPages: new Map(rows.pages.flatMap(questPageName)),
      },
      chapterId,
    );
    if (!result.ok) {
      if (result.issues.some((issue) => issue.code === "export.chapter-missing"))
        throw new NotFoundException("Chapter not found");
      throw new UnprocessableEntityException({ message: result.issues[0]?.message, diagnostics: result.issues });
    }
    const { document } = result;
    const { entry, created } = await this.library.add({
      label: document.label,
      pageCount: document.pages.length,
      requirements: document.requirements,
      document,
      contentSha256: createHash("sha256").update(canonicalJson(document)).digest("hex"),
    });
    return { entry: summary(entry), created };
  }

  async remove(id: string): Promise<void> {
    if (!(await this.library.remove(id))) throw new NotFoundException("Chapter not found");
  }

  private stored(row: CompositionComponent): Record<string, unknown> {
    return this.kinds.projectStored(row.kind, row.schemaVersion, row.body).body;
  }
}

/** A page the guided editor names after its Quest carries that Quest's node in its metadata. */
function questPageName(row: CompositionComponent): Array<[string, string]> {
  const { generatedName, questNodeId } = row.authoringMetadata;
  return generatedName === true && typeof questNodeId === "string" && typeof row.body.pageId === "string"
    ? [[row.body.pageId, questNodeId]]
    : [];
}

function summary(entry: LibraryChapter): LibraryChapterSummary {
  return {
    id: entry.id,
    label: entry.label,
    pageCount: entry.pageCount,
    requirements: entry.requirements,
    createdAt: entry.createdAt.toISOString(),
  };
}
