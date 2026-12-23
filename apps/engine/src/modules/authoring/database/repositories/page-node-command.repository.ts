import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { DataSource, IsNull, type EntityManager } from "typeorm";
import {
  applyBookCommands,
  BookCommandError,
  applyPageNodeCommands,
  canonicalJson,
  CONTENT_KIND,
  NodeCommandError,
  followsNpcName,
  npcPageName,
  PAGE_NODE_COMMAND_LIMIT,
  type BookPageBody,
  type FlowBookBody,
  type PageNodeCommandRequest,
  type PageNodeCommandResult,
  type PageNodeCommandBatchRequest,
  type PageNodeCommandBatchResult,
} from "@apeyron-engineering/shared-types";
import { allocateNodeCommands } from "engine/modules/authoring/domain/allocate-node-commands.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import {
  SaveCompositionUnitDto,
  type SaveCompositionUnitOptions,
} from "engine/modules/authoring/dtos/composition-save-unit.dto.ts";
import {
  bookCommandsSchema,
  pageNodeCommandsSchema,
  pageNodeCreationCommandsSchema,
} from "engine/modules/authoring/dtos/page-node-command.dto.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { NodeCommandReceipt } from "engine/modules/authoring/database/entities/node-command-receipt.entity.ts";
import { present } from "engine/shared/present.ts";
import { lockAuthoringComposition } from "./authoring-composition-lock.ts";
import { CompositionSaveUnitRepository } from "./composition-save-unit.repository.ts";

export interface NodeCommandExecutionPolicy {
  saveOptions?: SaveCompositionUnitOptions;
  assertAllowed?: (previous: BookPageBody["nodes"], next: BookPageBody["nodes"]) => Promise<void>;
}

type NodeCommandInput = PageNodeCommandRequest | PageNodeCommandBatchRequest;
type PageEntry = Pick<PageNodeCommandRequest, "pageId" | "expectedPageRevision" | "commands">;
type CreateEntry = NonNullable<PageNodeCommandBatchRequest["createPages"]>[number];
type ParsedBookCommands = ReturnType<typeof parseBookCommands>;
type RenameCommand = Extract<ParsedBookCommands[number], { type: "page.rename" }>;
type DeleteCommand = Extract<ParsedBookCommands[number], { type: "page.remove" }>;
type PageBatch = ReturnType<typeof parsePageBatches>[number];
type LoadedPage = { entry: PageBatch; page: CompositionComponent };
type BookOrganization = ReturnType<typeof applyBookCommands>;
type CreatedPage = { temporaryId: string; pageId: string };
type FindComponent = (key: string, kind: string) => Promise<CompositionComponent | null>;
type Allocation = ReturnType<typeof allocateNodeCommands>;

interface SaveDraft {
  dto: SaveCompositionUnitDto;
  names: Map<string, string>;
  nextNodes: BookPageBody["nodes"];
}

function parseBookCommands(request: NodeCommandInput) {
  const organization = bookCommandsSchema.safeParse("pages" in request ? (request.bookCommands ?? []) : []);
  if (!organization.success)
    throw new BadRequestException({
      code: "node-command.invalid",
      message: "Invalid Book commands.",
      issues: organization.error.issues,
    });
  return organization.data;
}

function hasInvalidCreateEntry(creates: readonly CreateEntry[]): boolean {
  return creates.some(
    (entry) =>
      !entry.temporaryId.trim() || entry.temporaryId.length > 128 || !entry.label.trim() || entry.label.length > 160,
  );
}

function totalCommandCount(
  entries: readonly PageEntry[],
  creates: readonly CreateEntry[],
  bookCommands: ParsedBookCommands,
): number {
  return (
    entries.reduce((count, entry) => count + entry.commands.length, 0) +
    creates.reduce((count, entry) => count + entry.commands.length, 0) +
    bookCommands.length
  );
}

function assertBatchShape(
  entries: readonly PageEntry[],
  creates: readonly CreateEntry[],
  bookCommands: ParsedBookCommands,
): void {
  if (
    entries.length + creates.length + bookCommands.length === 0 ||
    entries.length + creates.length > 64 ||
    new Set(creates.map((entry) => entry.temporaryId)).size !== creates.length ||
    hasInvalidCreateEntry(creates) ||
    new Set(entries.map((entry) => entry.pageId)).size !== entries.length ||
    totalCommandCount(entries, creates, bookCommands) > PAGE_NODE_COMMAND_LIMIT
  ) {
    throw new BadRequestException({
      code: "node-command.invalid",
      message: "The batch must contain distinct pages and a limited number of commands.",
    });
  }
}

function assertCreateCommandsValid(creates: readonly CreateEntry[]): void {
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
}

function parsePageBatches(entries: readonly PageEntry[]) {
  return entries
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
}

function addRevisionOnlyBatches(batches: PageBatch[], targets: ReadonlyArray<RenameCommand | DeleteCommand>): void {
  for (const target of targets) {
    const existing = batches.find((entry) => entry.pageId === target.pageId);
    if (existing && existing.expectedPageRevision !== target.expectedPageRevision)
      throw new BadRequestException({
        code: "node-command.invalid",
        message: "Conflicting revisions for the same page.",
      });
    if (!existing)
      batches.push({ pageId: target.pageId, expectedPageRevision: target.expectedPageRevision, commands: [] });
  }
}

function reconcileBookPageCommands(
  batches: PageBatch[],
  creates: readonly CreateEntry[],
  bookCommands: ParsedBookCommands,
) {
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
  addRevisionOnlyBatches(batches, [...renames, ...deletions]);
  if (batches.length + creates.length > 64)
    throw new BadRequestException({ code: "node-command.invalid", message: "The batch exceeds 64 pages." });
  batches.sort((left, right) => left.pageId.localeCompare(right.pageId));
  return { renames, deletedIds };
}

function replayReceipt(prior: NodeCommandReceipt, requestHash: string) {
  if (prior.requestHash !== requestHash)
    throw new ConflictException({
      code: "node-command.request-reused",
      message: "This request id was already used for other commands.",
    });
  return prior.result;
}

async function resolveBook(
  manager: EntityManager,
  find: FindComponent,
  request: NodeCommandInput,
  entries: readonly PageEntry[],
  creates: readonly CreateEntry[],
  bookCommands: ParsedBookCommands,
) {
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
  return { book, createBook };
}

function applyBookOrganization(book: CompositionComponent, bookCommands: ParsedBookCommands) {
  try {
    return applyBookCommands(book.body as FlowBookBody, bookCommands, randomUUID);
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
}

function resolveCreatedChapter(organization: BookOrganization, id: string | null | undefined): string | null {
  return id === null || id === undefined ? null : organization.resolveChapter(id);
}

function assertCreatedChaptersExist(creates: readonly CreateEntry[], organization: BookOrganization): void {
  for (const entry of creates) {
    const chapterId = resolveCreatedChapter(organization, entry.chapterId);
    if (chapterId !== null && !organization.book.chapters.some((chapter) => chapter.id === chapterId))
      throw new NotFoundException("Chapter not found");
  }
}

async function loadPages(find: FindComponent, batches: readonly PageBatch[], book: CompositionComponent) {
  const pages: LoadedPage[] = [];
  for (const entry of batches) {
    const page = await find(`flow-page:${entry.pageId}`, CONTENT_KIND.FLOW_PAGE);
    if (!page || !(book.body as FlowBookBody).pages.some((item) => item.id === entry.pageId))
      throw new NotFoundException("Page not found");
    pages.push({ entry, page });
  }
  return pages;
}

function assertRevisionsCurrent(
  pages: readonly LoadedPage[],
  book: CompositionComponent,
  request: NodeCommandInput,
): void {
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
}

function editedPageBody(page: CompositionComponent, entry: PageBatch): BookPageBody {
  try {
    return applyPageNodeCommands(page.body as BookPageBody, entry.commands);
  } catch (error) {
    if (!(error instanceof NodeCommandError)) throw error;
    throw new UnprocessableEntityException({
      code: `node-command.${error.code}`,
      message: error.message,
      pageId: entry.pageId,
      commandIndex: error.commandIndex,
    });
  }
}

function createdPageBody(pageId: string, entry: CreateEntry, commands: PageBatch["commands"]): BookPageBody {
  try {
    return applyPageNodeCommands(
      { schemaVersion: 1, pageId, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] },
      commands,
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
}

function planPageCreations(
  creates: readonly CreateEntry[],
  createGroups: Allocation["groups"],
  draft: SaveDraft,
): CreatedPage[] {
  const createdPages: CreatedPage[] = [];
  for (const [index, entry] of creates.entries()) {
    const commands = createGroups[index];
    if (!commands) throw new BadRequestException({ code: "node-command.invalid", message: "Missing page commands." });
    const pageId = randomUUID();
    createdPages.push({ temporaryId: entry.temporaryId, pageId });
    const next = createdPageBody(pageId, entry, commands);
    draft.nextNodes.push(...next.nodes);
    draft.dto.createComponents.push({
      kind: CONTENT_KIND.FLOW_PAGE,
      key: `flow-page:${pageId}`,
      label: entry.label.trim(),
      schemaVersion: 1,
      body: next,
    });
  }
  return createdPages;
}

function insertPage(pages: FlowBookBody["pages"], page: FlowBookBody["pages"][number], index: number | undefined) {
  const follower = index === undefined ? undefined : pages.filter((entry) => entry.chapterId === page.chapterId)[index];
  if (follower) pages.splice(pages.indexOf(follower), 0, page);
  else pages.push(page);
}

function buildNextBook(
  organization: BookOrganization,
  names: ReadonlyMap<string, string>,
  createdPages: readonly CreatedPage[],
  creates: readonly CreateEntry[],
) {
  const pages = organization.book.pages.map((entry) => {
    const label = names.get(entry.id);
    return label === undefined ? entry : { ...entry, label };
  });
  for (const [position, { pageId }] of createdPages.entries()) {
    const create = creates[position];
    if (!create) throw new BadRequestException({ code: "node-command.invalid", message: "Missing page creation." });
    const chapterId = resolveCreatedChapter(organization, create.chapterId);
    insertPage(pages, { id: pageId, label: create.label.trim(), chapterId }, create.index);
  }
  return { ...organization.book, pages };
}

async function savedRevision(find: FindComponent, key: string, kind: string): Promise<number> {
  const row = present(await find(key, kind), `saved ${kind} ${key}`);
  return row.lockVersion;
}

async function collectRevisions(
  find: FindComponent,
  pages: readonly LoadedPage[],
  createdPages: readonly CreatedPage[],
  deletedIds: ReadonlySet<string>,
) {
  const revisions: PageNodeCommandBatchResult["pages"] = [];
  for (const { entry, page } of pages)
    if (!deletedIds.has(entry.pageId))
      revisions.push({
        pageId: entry.pageId,
        pageRevision: await savedRevision(find, page.key, CONTENT_KIND.FLOW_PAGE),
      });
  for (const entry of createdPages)
    revisions.push({
      pageId: entry.pageId,
      pageRevision: await savedRevision(find, `flow-page:${entry.pageId}`, CONTENT_KIND.FLOW_PAGE),
    });
  return revisions;
}

function buildResult(
  request: NodeCommandInput,
  outcome: {
    bookRevision: number;
    changedRows: number;
    allocation: Allocation;
    revisions: PageNodeCommandBatchResult["pages"];
    deletedIds: ReadonlySet<string>;
    organization: BookOrganization;
    createdPages: readonly CreatedPage[];
  },
): PageNodeCommandResult | PageNodeCommandBatchResult {
  const { bookRevision, changedRows, allocation, revisions, deletedIds, organization, createdPages } = outcome;
  const allocated = {
    ...(allocation.identities.length ? { allocatedNodes: allocation.identities } : {}),
    ...(allocation.edges.length ? { allocatedEdges: allocation.edges } : {}),
  };
  if (!("pages" in request)) {
    const [revision] = revisions;
    if (!revision) throw new NotFoundException("Page not found");
    return { saved: true, requestId: request.requestId, bookRevision, changedRows, ...allocated, ...revision };
  }
  return {
    saved: true,
    requestId: request.requestId,
    bookRevision,
    changedRows,
    ...allocated,
    pages: revisions,
    ...(deletedIds.size ? { deletedPages: [...deletedIds] } : {}),
    ...(organization.createdChapters.length ? { createdChapters: organization.createdChapters } : {}),
    ...(createdPages.length ? { createdPages: [...createdPages] } : {}),
  };
}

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

  private pageLabel(
    rename: RenameCommand | undefined,
    page: CompositionComponent,
    next: BookPageBody,
  ): string | undefined {
    if (rename) return rename.label.trim();
    const generatedTitle = this.generatedTitle(page, next);
    if (typeof generatedTitle !== "string" || generatedTitle === page.label) return undefined;
    return generatedTitle;
  }

  private generatedTitle(page: CompositionComponent, next: BookPageBody): string | null | undefined {
    if (page.authoringMetadata.generatedName !== true) return undefined;
    if (followsNpcName(page.authoringMetadata)) return npcPageName(next);
    return this.generatedQuestTitle(next, page.authoringMetadata.questNodeId);
  }

  private planPageEdits(
    pages: LoadedPage[],
    renames: RenameCommand[],
    deletedIds: ReadonlySet<string>,
    draft: SaveDraft,
  ): void {
    for (const { entry, page } of pages) {
      if (deletedIds.has(entry.pageId)) {
        draft.dto.deleteComponents.push({ id: page.id, expectedLockVersion: page.lockVersion });
        continue;
      }
      const next = editedPageBody(page, entry);
      draft.nextNodes.push(...next.nodes);
      const rename = renames.findLast((command) => command.pageId === entry.pageId);
      const label = this.pageLabel(rename, page, next);
      if (label !== undefined) draft.names.set(entry.pageId, label);
      draft.dto.updateComponents.push({
        id: page.id,
        expectedLockVersion: entry.expectedPageRevision,
        body: next,
        ...(rename ? { authoringMetadata: { ...page.authoringMetadata, generatedName: false } } : {}),
        ...(label !== undefined ? { label } : {}),
      });
    }
  }

  private executeTransaction(
    compositionId: string,
    request: NodeCommandInput,
    policy: NodeCommandExecutionPolicy,
  ): Promise<PageNodeCommandResult | PageNodeCommandBatchResult> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction((manager) =>
      this.executeLocked(manager, tenantId, compositionId, request, policy),
    );
  }

  private async executeLocked(
    manager: EntityManager,
    tenantId: string,
    compositionId: string,
    request: NodeCommandInput,
    policy: NodeCommandExecutionPolicy,
  ): Promise<PageNodeCommandResult | PageNodeCommandBatchResult> {
    await lockAuthoringComposition(manager, tenantId, compositionId);
    const entries: PageEntry[] = "pages" in request ? [...request.pages] : [request];
    const creates = "pages" in request ? (request.createPages ?? []) : [];
    const bookCommands = parseBookCommands(request);
    assertBatchShape(entries, creates, bookCommands);
    assertCreateCommandsValid(creates);
    const batches = parsePageBatches(entries);
    const { renames, deletedIds } = reconcileBookPageCommands(batches, creates, bookCommands);
    const requestHash = createHash("sha256").update(canonicalJson(request)).digest("hex");
    const prior = await manager.findOneBy(NodeCommandReceipt, {
      tenantId,
      compositionId,
      requestId: request.requestId,
    });
    if (prior) return replayReceipt(prior, requestHash);
    const find: FindComponent = (key, kind) =>
      manager.findOneBy(CompositionComponent, { tenantId, compositionId, key, kind, deletedAt: IsNull() });
    const { book, createBook } = await resolveBook(manager, find, request, entries, creates, bookCommands);
    const organization = applyBookOrganization(book, bookCommands);
    assertCreatedChaptersExist(creates, organization);
    const pages = await loadPages(find, batches, book);
    assertRevisionsCurrent(pages, book, request);
    const allocation = allocateNodeCommands(
      [...batches.map((entry) => entry.commands), ...creates.map((entry) => entry.commands)],
      pages.flatMap(({ page }) => (page.body as BookPageBody).nodes),
      pages.flatMap(({ page }) => (page.body as BookPageBody).edges),
    );
    batches.forEach((entry, index) => {
      entry.commands = present(allocation.groups[index], `allocated commands of page ${entry.pageId}`);
    });
    const dto = new SaveCompositionUnitDto();
    dto.unit = { type: "flow-page", resourceKey: pages[0]?.page.key ?? "server:flow-book" };
    dto.expectedFlowBookLockVersion = createBook ? undefined : request.expectedBookRevision;
    const draft: SaveDraft = { dto, names: new Map<string, string>(), nextNodes: [] };
    this.planPageEdits(pages, renames, deletedIds, draft);
    const createdPages = planPageCreations(creates, allocation.groups.slice(batches.length), draft);
    await policy.assertAllowed?.(
      pages.flatMap(({ page }) => (page.body as BookPageBody).nodes),
      draft.nextNodes,
    );
    const nextBook = buildNextBook(organization, draft.names, createdPages, creates);
    if (createBook)
      dto.createComponents.push({
        kind: CONTENT_KIND.FLOW_BOOK,
        key: "server:flow-book",
        label: "Flow Book",
        schemaVersion: 1,
        body: nextBook,
      });
    else if (draft.names.size || createdPages.length || bookCommands.length)
      dto.updateComponents.push({ id: book.id, expectedLockVersion: book.lockVersion, body: nextBook });
    const saved = await this.saves.saveLocked(manager, tenantId, compositionId, dto, {
      ...policy.saveOptions,
      nodeCommandPageIds: batches.map((entry) => entry.pageId),
      nodeCommandCreatedPageIds: createdPages.map((entry) => entry.pageId),
      nodeCommandCreateBook: createBook,
      nodeCommandBookEdit: bookCommands.length > 0,
      nodeCommandDeletedPageIds: [...deletedIds],
    });
    const revisions = await collectRevisions(find, pages, createdPages, deletedIds);
    const bookRevision = await savedRevision(find, book.key, CONTENT_KIND.FLOW_BOOK);
    const result = buildResult(request, {
      bookRevision,
      changedRows: saved.changedRows,
      allocation,
      revisions,
      deletedIds,
      organization,
      createdPages,
    });
    await manager.insert(NodeCommandReceipt, {
      tenantId,
      compositionId,
      requestId: request.requestId,
      requestHash,
      result,
    });
    return result;
  }
}
