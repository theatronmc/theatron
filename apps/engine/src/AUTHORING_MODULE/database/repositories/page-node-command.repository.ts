import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { DataSource, IsNull } from "typeorm";
import {
  applyBookCommands,
  BookCommandError,
  applyPageNodeCommands,
  canonicalJson,
  CONTENT_KIND,
  NodeCommandError,
  npcPageName,
  PAGE_NODE_COMMAND_LIMIT,
  type BookPageBody,
  type FlowBookBody,
  type PageNodeCommandRequest,
  type PageNodeCommandResult,
  type PageNodeCommandBatchRequest,
  type PageNodeCommandBatchResult,
} from "@apeyron-engineering/shared-types";
import { allocateNodeCommands } from "../../domain/allocate-node-commands.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { SaveCompositionUnitDto, type SaveCompositionUnitOptions } from "../../dtos/composition-save-unit.dto.ts";
import {
  bookCommandsSchema,
  pageNodeCommandsSchema,
  pageNodeCreationCommandsSchema,
} from "../../dtos/page-node-command.dto.ts";
import { CompositionComponent } from "../entities/composition-component.entity.ts";
import { NodeCommandReceipt } from "../entities/node-command-receipt.entity.ts";
import { lockAuthoringComposition } from "./authoring-composition-lock.ts";
import { CompositionSaveUnitRepository } from "./composition-save-unit.repository.ts";

export interface NodeCommandExecutionPolicy {
  saveOptions?: SaveCompositionUnitOptions;
  /** Shared admission, after receipt lookup and before any write. */
  assertAllowed?: (previous: BookPageBody["nodes"], next: BookPageBody["nodes"]) => Promise<void>;
}

/** Atomic node edits reuse the same invariant checks as every existing authoring writer. */
@Injectable()
export class PageNodeCommandRepository extends TenantScopedRepository<NodeCommandReceipt> {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
    private readonly saves: CompositionSaveUnitRepository,
  ) {
    super(dataSource.getRepository(NodeCommandReceipt), tenantCtx);
  }

  private generatedQuestTitle(page: BookPageBody, questNodeId: unknown): string | undefined {
    const quest = page.nodes.find((node) => node.id === questNodeId && node.nodeType === "quest");
    return quest ? String(quest.config.title).trim() || "New Quest" : undefined;
  }

  execute(
    compositionId: string,
    request: PageNodeCommandRequest,
    policy: NodeCommandExecutionPolicy = {},
  ): Promise<PageNodeCommandResult> {
    return this.executeTransaction(compositionId, request, policy) as Promise<PageNodeCommandResult>;
  }

  executeBatch(
    compositionId: string,
    request: PageNodeCommandBatchRequest,
    policy: NodeCommandExecutionPolicy = {},
  ): Promise<PageNodeCommandBatchResult> {
    return this.executeTransaction(compositionId, request, policy) as Promise<PageNodeCommandBatchResult>;
  }

  private executeTransaction(
    compositionId: string,
    request: PageNodeCommandRequest | PageNodeCommandBatchRequest,
    policy: NodeCommandExecutionPolicy,
  ): Promise<PageNodeCommandResult | PageNodeCommandBatchResult> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction(async (manager) => {
      await lockAuthoringComposition(manager, tenantId, compositionId);
      const entries = "pages" in request ? [...request.pages] : [request];
      const creates = "pages" in request ? (request.createPages ?? []) : [];
      const organization = bookCommandsSchema.safeParse("pages" in request ? (request.bookCommands ?? []) : []);
      if (!organization.success)
        throw new BadRequestException({
          code: "node-command.invalid",
          message: "Invalid Book commands.",
          issues: organization.error.issues,
        });
      const bookCommands = organization.data;
      if (
        entries.length + creates.length + bookCommands.length === 0 ||
        entries.length + creates.length > 64 ||
        new Set(creates.map((entry) => entry.temporaryId)).size !== creates.length ||
        creates.some(
          (entry) =>
            !entry.temporaryId.trim() ||
            entry.temporaryId.length > 128 ||
            !entry.label.trim() ||
            entry.label.length > 160,
        ) ||
        new Set(entries.map((entry) => entry.pageId)).size !== entries.length ||
        entries.reduce((count, entry) => count + entry.commands.length, 0) +
          creates.reduce((count, entry) => count + entry.commands.length, 0) +
          bookCommands.length >
          PAGE_NODE_COMMAND_LIMIT
      ) {
        throw new BadRequestException({
          code: "node-command.invalid",
          message: "The batch must contain distinct pages and a limited number of commands.",
        });
      }
      for (const entry of creates) {
        const parsed = pageNodeCreationCommandsSchema.safeParse(entry.commands);
        if (!parsed.success)
          throw new BadRequestException({
            code: "node-command.invalid",
            temporaryId: entry.temporaryId,
            message: "Invalid commands.",
            issues: parsed.error.issues,
          });
      }
      const batches = entries
        .map((entry) => {
          const parsed = pageNodeCommandsSchema.safeParse(entry.commands);
          if (!parsed.success)
            throw new BadRequestException({
              code: "node-command.invalid",
              pageId: entry.pageId,
              message: "Invalid commands.",
              issues: parsed.error.issues,
            });
          return { ...entry, commands: parsed.data };
        })
        .sort((left, right) => left.pageId.localeCompare(right.pageId));
      const renames = bookCommands.filter((command) => command.type === "page.rename");
      const deletions = bookCommands.filter((command) => command.type === "page.remove");
      const deletedIds = new Set(deletions.map((command) => command.pageId));
      if (
        deletedIds.size !== deletions.length ||
        batches.some((entry) => deletedIds.has(entry.pageId)) ||
        renames.some((entry) => deletedIds.has(entry.pageId))
      )
        throw new BadRequestException({
          code: "node-command.invalid",
          message: "A deleted page cannot receive more commands in the same batch.",
        });
      for (const rename of [...renames, ...deletions]) {
        const existing = batches.find((entry) => entry.pageId === rename.pageId);
        if (existing && existing.expectedPageRevision !== rename.expectedPageRevision)
          throw new BadRequestException({
            code: "node-command.invalid",
            message: "Conflicting revisions for the same page.",
          });
        if (!existing)
          batches.push({ pageId: rename.pageId, expectedPageRevision: rename.expectedPageRevision, commands: [] });
      }
      if (batches.length + creates.length > 64)
        throw new BadRequestException({ code: "node-command.invalid", message: "The batch exceeds 64 pages." });
      batches.sort((left, right) => left.pageId.localeCompare(right.pageId));
      const requestHash = createHash("sha256").update(canonicalJson(request)).digest("hex");
      const prior = await manager.findOneBy(NodeCommandReceipt, {
        tenantId,
        compositionId,
        requestId: request.requestId,
      });
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new ConflictException({
            code: "node-command.request-reused",
            message: "This request id was already used for other commands.",
          });
        return prior.result;
      }
      const find = (key: string, kind: string) =>
        manager.findOneBy(CompositionComponent, { tenantId, compositionId, key, kind, deletedAt: IsNull() });
      const storedBook = await find("server:flow-book", CONTENT_KIND.FLOW_BOOK);
      const createBook =
        !storedBook &&
        request.expectedBookRevision === 0 &&
        (creates.length > 0 || bookCommands.length > 0) &&
        entries.length === 0;
      if (!storedBook && !createBook) throw new NotFoundException("Book not found");
      const book =
        storedBook ??
        manager.create(CompositionComponent, {
          key: "server:flow-book",
          kind: CONTENT_KIND.FLOW_BOOK,
          label: "Flow Book",
          lockVersion: 0,
          body: { schemaVersion: 1, chapters: [], pages: [] },
          authoringMetadata: {},
        });
      if (book.lockVersion !== request.expectedBookRevision)
        throw new ConflictException({
          code: "node-command.stale",
          message: "The Book changed.",
          bookRevision: book.lockVersion,
        });
      let organizationResult: ReturnType<typeof applyBookCommands>;
      try {
        organizationResult = applyBookCommands(book.body as FlowBookBody, bookCommands, randomUUID);
      } catch (error) {
        if (!(error instanceof BookCommandError)) throw error;
        const details = {
          code: `node-command.${error.code}`,
          message: error.message,
          commandIndex: error.commandIndex,
        };
        if (error.code.endsWith("-missing")) throw new NotFoundException(details);
        throw new UnprocessableEntityException(details);
      }
      const organizedBook = organizationResult.book;
      const createdChapterId = (id: string | null | undefined) =>
        id === null || id === undefined ? null : organizationResult.resolveChapter(id);
      for (const entry of creates)
        if (
          entry.chapterId !== null &&
          entry.chapterId !== undefined &&
          !organizedBook.chapters.some((chapter) => chapter.id === createdChapterId(entry.chapterId))
        )
          throw new NotFoundException("Chapter not found");
      const pages: Array<{ entry: (typeof batches)[number]; page: CompositionComponent }> = [];
      for (const entry of batches) {
        const page = await find(`flow-page:${entry.pageId}`, CONTENT_KIND.FLOW_PAGE);
        if (!page || !(book.body as FlowBookBody).pages.some((item) => item.id === entry.pageId))
          throw new NotFoundException("Page not found");
        pages.push({ entry, page });
      }
      // Check every revision before constructing or persisting any prospective page.
      for (const { entry, page } of pages) {
        if (page.lockVersion !== entry.expectedPageRevision || book.lockVersion !== request.expectedBookRevision)
          throw new ConflictException({
            code: "node-command.stale",
            message: "The page or the Book changed. Reload before editing.",
            pageId: entry.pageId,
            pageRevision: page.lockVersion,
            bookRevision: book.lockVersion,
          });
      }
      const allocation = allocateNodeCommands(
        [...batches.map((entry) => entry.commands), ...creates.map((entry) => entry.commands)],
        pages.flatMap(({ page }) => (page.body as BookPageBody).nodes),
        pages.flatMap(({ page }) => (page.body as BookPageBody).edges),
      );
      batches.forEach((entry, index) => {
        entry.commands = allocation.groups[index]!;
      });
      const dto = new SaveCompositionUnitDto();
      dto.unit = { type: "flow-page", resourceKey: pages[0]?.page.key ?? "server:flow-book" };
      dto.expectedFlowBookLockVersion = createBook ? undefined : request.expectedBookRevision;
      const names = new Map<string, string>();
      const nextNodes: BookPageBody["nodes"] = [];
      for (const { entry, page } of pages) {
        if (deletedIds.has(entry.pageId)) {
          dto.deleteComponents.push({ id: page.id, expectedLockVersion: page.lockVersion });
          continue;
        }
        let next: BookPageBody;
        try {
          next = applyPageNodeCommands(page.body as BookPageBody, entry.commands);
        } catch (error) {
          if (!(error instanceof NodeCommandError)) throw error;
          throw new UnprocessableEntityException({
            code: `node-command.${error.code}`,
            message: error.message,
            pageId: entry.pageId,
            commandIndex: error.commandIndex,
          });
        }
        nextNodes.push(...next.nodes);
        const rename = renames.findLast((command) => command.pageId === entry.pageId);
        const generatedTitle =
          !rename && page.authoringMetadata.generatedName === true
            ? (npcPageName(next) ?? this.generatedQuestTitle(next, page.authoringMetadata.questNodeId))
            : undefined;
        const label =
          rename?.label.trim() ??
          (typeof generatedTitle === "string" && generatedTitle !== page.label ? generatedTitle : undefined);
        if (label !== undefined) names.set(entry.pageId, label);
        dto.updateComponents.push({
          id: page.id,
          expectedLockVersion: entry.expectedPageRevision,
          body: next,
          ...(rename ? { authoringMetadata: { ...page.authoringMetadata, generatedName: false } } : {}),
          ...(label !== undefined ? { label } : {}),
        });
      }
      const createdPages = creates.map((entry) => ({ temporaryId: entry.temporaryId, pageId: randomUUID() }));
      for (const [index, entry] of creates.entries()) {
        const pageId = createdPages[index].pageId;
        let next: BookPageBody;
        try {
          next = applyPageNodeCommands(
            { schemaVersion: 1, pageId, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] },
            allocation.groups[batches.length + index],
          );
        } catch (error) {
          if (!(error instanceof NodeCommandError)) throw error;
          throw new UnprocessableEntityException({
            code: `node-command.${error.code}`,
            message: error.message,
            temporaryId: entry.temporaryId,
            commandIndex: error.commandIndex,
          });
        }
        nextNodes.push(...next.nodes);
        dto.createComponents.push({
          kind: CONTENT_KIND.FLOW_PAGE,
          key: `flow-page:${pageId}`,
          label: entry.label.trim(),
          schemaVersion: 1,
          body: next,
        });
      }
      await policy.assertAllowed?.(
        pages.flatMap(({ page }) => (page.body as BookPageBody).nodes),
        nextNodes,
      );
      const nextBook = {
        ...organizedBook,
        pages: [
          ...organizedBook.pages.map((entry) =>
            names.has(entry.id) ? { ...entry, label: names.get(entry.id)! } : entry,
          ),
          ...createdPages.map((entry, index) => ({
            id: entry.pageId,
            label: creates[index].label.trim(),
            chapterId: createdChapterId(creates[index].chapterId),
          })),
        ],
      };
      if (createBook)
        dto.createComponents.push({
          kind: CONTENT_KIND.FLOW_BOOK,
          key: "server:flow-book",
          label: "Flow Book",
          schemaVersion: 1,
          body: nextBook,
        });
      else if (names.size || createdPages.length || bookCommands.length)
        dto.updateComponents.push({ id: book.id, expectedLockVersion: book.lockVersion, body: nextBook });
      const saved = await this.saves.saveLocked(manager, tenantId, compositionId, dto, {
        ...policy.saveOptions,
        nodeCommandPageIds: batches.map((entry) => entry.pageId),
        nodeCommandCreatedPageIds: createdPages.map((entry) => entry.pageId),
        nodeCommandCreateBook: createBook,
        nodeCommandBookEdit: bookCommands.length > 0,
        nodeCommandDeletedPageIds: [...deletedIds],
      });
      const revisions: PageNodeCommandBatchResult["pages"] = [];
      for (const { entry, page } of pages)
        if (!deletedIds.has(entry.pageId))
          revisions.push({
            pageId: entry.pageId,
            pageRevision: (await find(page.key, CONTENT_KIND.FLOW_PAGE))!.lockVersion,
          });
      for (const entry of createdPages)
        revisions.push({
          pageId: entry.pageId,
          pageRevision: (await find(`flow-page:${entry.pageId}`, CONTENT_KIND.FLOW_PAGE))!.lockVersion,
        });
      const bookRevision = (await find(book.key, CONTENT_KIND.FLOW_BOOK))!.lockVersion;
      const result: PageNodeCommandResult | PageNodeCommandBatchResult =
        "pages" in request
          ? {
              saved: true,
              requestId: request.requestId,
              bookRevision,
              changedRows: saved.changedRows,
              ...(allocation.identities.length ? { allocatedNodes: allocation.identities } : {}),
              ...(allocation.edges.length ? { allocatedEdges: allocation.edges } : {}),
              pages: revisions,
              ...(deletedIds.size ? { deletedPages: [...deletedIds] } : {}),
              ...(organizationResult.createdChapters.length
                ? { createdChapters: organizationResult.createdChapters }
                : {}),
              ...(createdPages.length ? { createdPages } : {}),
            }
          : {
              saved: true,
              requestId: request.requestId,
              bookRevision,
              changedRows: saved.changedRows,
              ...(allocation.identities.length ? { allocatedNodes: allocation.identities } : {}),
              ...(allocation.edges.length ? { allocatedEdges: allocation.edges } : {}),
              ...revisions[0],
            };
      await manager.insert(NodeCommandReceipt, {
        tenantId,
        compositionId,
        requestId: request.requestId,
        requestHash,
        result,
      });
      return result;
    });
  }
}
