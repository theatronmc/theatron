import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { ChapterInstallResult } from "@apeyron-engineering/shared-types";
import { ChapterInstallRepository } from "engine/modules/authoring/database/repositories/chapter-install.repository.ts";
import { LibraryChapterRepository } from "engine/modules/authoring/database/repositories/library-chapter.repository.ts";
import { ServerCompositionService } from "./server-composition.service.ts";

@Injectable()
export class ChapterInstallService {
  constructor(
    private readonly library: LibraryChapterRepository,
    private readonly compositions: ServerCompositionService,
    private readonly installs: ChapterInstallRepository,
  ) {}

  async install(serverId: string, libraryChapterId: string): Promise<ChapterInstallResult> {
    const entry = await this.library.findById(libraryChapterId);
    if (!entry) throw new NotFoundException("Chapter not found");
    if (entry.document.requirements.some((requirement) => requirement.kind === "binding"))
      throw new ConflictException({
        code: "install.binding-unsupported",
        message: "This chapter needs elements linked on the map, which can't be installed yet.",
      });
    const { composition } = await this.compositions.ensure(serverId);
    const install = await this.installs.install(composition.id, entry.document);
    return {
      chapter: install.chapter,
      pages: install.pages.map((page) => ({ id: page.entry.id, label: page.entry.label })),
      createdVariables: install.variables.map((variable) => variable.key),
      renamedVariables: Object.fromEntries(install.renamedVariables),
      unpublishedAliases: install.unpublishedAliases,
    };
  }
}
