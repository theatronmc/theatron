import { Injectable, NotFoundException } from "@nestjs/common";
import type { LibraryChapterDetail, LibraryChapterSummary } from "@apeyron-engineering/shared-types";
import { LibraryChapterRepository } from "engine/modules/authoring/database/repositories/library-chapter.repository.ts";
import type { LibraryChapter } from "engine/modules/authoring/database/entities/library-chapter.entity.ts";

@Injectable()
export class ChapterLibraryService {
  constructor(private readonly library: LibraryChapterRepository) {}

  async list(): Promise<LibraryChapterSummary[]> {
    return (await this.library.list()).map(summary);
  }

  async get(id: string): Promise<LibraryChapterDetail> {
    const entry = await this.library.findById(id);
    if (!entry) throw new NotFoundException("Chapter not found");
    return { ...summary(entry), document: entry.document };
  }

  async remove(id: string): Promise<void> {
    if (!(await this.library.remove(id))) throw new NotFoundException("Chapter not found");
  }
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
