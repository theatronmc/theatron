import type {
  BookPageBody,
  ChapterStyle,
  BookPageComponentDetail,
  CreateCompositionComponentInput,
  FlowBookBody,
  FlowPageBody,
} from "@apeyron-engineering/shared-types";
import {
  FLOW_BOOK_MAX_CHAPTERS,
  DEFAULT_CHAPTER_ICON,
  withChapterColors,
  FLOW_BOOK_MAX_ALL_PAGES,
  partitionBookPages,
  validateCompositionPage,
  reorderQuestObjectives,
} from "@apeyron-engineering/shared-types";
import type { QuestTransitionConfirmation } from "@/features/authoring-kernel/save-units/contract";
import { flowNodeMoveInput, gameplayPageDetail } from "@/features/studio-flow/codec/flow-book-projection";
import { flowQuestImpact } from "@/features/studio-flow/codec/flow-quest-impact";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import {
  describeBlockingReferences,
  FlowBookSessionError,
} from "@/features/studio-flow/domain/flow-book-session-error";

export interface FlowBookSessionAdapter {
  load(pageId?: string | null): Promise<FlowBookAuthoringSnapshot>;
  reorderObjectives?(
    pages: FlowPageBody[],
    questKey: string,
    baseline: FlowBookAuthoringSnapshot,
    confirmations: QuestTransitionConfirmation[],
  ): Promise<FlowBookAuthoringSnapshot>;
  move?(
    nodeId: string,
    source: FlowBookAuthoringSnapshot,
    destination: FlowBookAuthoringSnapshot,
    questTransitions?: QuestTransitionConfirmation[],
  ): Promise<[FlowBookAuthoringSnapshot, FlowBookAuthoringSnapshot]>;
  save(
    book: FlowBookBody,
    page: BookPageBody | null,
    baseline: FlowBookAuthoringSnapshot,
    membership: FlowBookMembershipChanges,
  ): Promise<FlowBookAuthoringSnapshot>;
}

export interface FlowBookMembershipChanges {
  save: "book" | "page";
  createdPages: BookPageBody[];
  deletedPages: BookPageComponentDetail[];
  renamedPageIds?: string[];
  questTransitions?: QuestTransitionConfirmation[];
  createdStoryComponents?: CreateCompositionComponentInput[];
}

export type FlowBookLifecycle =
  "initial" | "empty" | "dirty" | "saving" | "clean" | "conflicted" | "load-error" | "save-error";

export interface FlowBookSessionState {
  snapshot: FlowBookAuthoringSnapshot | null;
  book: FlowBookBody | null;
  page: BookPageBody | null;
  lifecycle: FlowBookLifecycle;
  dirty: boolean;
  dirtyUnit: "book" | "page" | null;
  saving: boolean;
  moveConflictPageId: string | null;
  dirtyPageIds: string[];
}

export interface FlowBookAuthoringSession {
  getState(): FlowBookSessionState;
  getReferencePages(): FlowPageBody[];
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  acceptRemote(snapshot: FlowBookAuthoringSnapshot): void;
  openPage(pageId: string): Promise<boolean>;
  moveNode(nodeId: string, destinationPageId: string): Promise<void>;
  reorderObjective(nodeId: string, position: number): Promise<void>;
  createFirstPage(label: string): string | null;
  createPage(
    chapterId?: string | null,
    label?: string,
    content?: Pick<BookPageBody, "nodes" | "edges" | "viewport">,
  ): string | null;
  createChapter(label?: string): string | null;
  renameChapter(chapterId: string, label: string): boolean;
  setChapterStyle(chapterId: string, style: ChapterStyle): boolean;
  reorderChapter(chapterId: string, index: number): boolean;
  renamePage(pageId: string, label: string): boolean;
  /** Chapters organize pages without constraining their contents. */
  canMovePage(pageId: string, chapterId: string | null): boolean;
  movePage(pageId: string, chapterId: string | null, index: number): boolean;
  deletePage(pageId: string): FlowBookDeleteResult | null;
  confirmDeletePage(pageId: string): boolean;
  deleteChapter(chapterId: string): FlowBookChapterDeleteResult | null;
  confirmDeleteChapter(chapterId: string): boolean;
  updatePage(page: BookPageBody): boolean;
  save(createdStoryComponents?: CreateCompositionComponentInput[]): Promise<void>;
  discardChanges(): void;
  reload(pageId?: string | null): Promise<void>;
}

export interface FlowBookDeleteResult {
  deleted: boolean;
  impact: { nodeCount: number } | null;
}

export interface FlowBookChapterDeleteResult {
  deleted: boolean;
  impact: { pageCount: number; pageLabels: string[] } | null;
}

export function createFlowBookAuthoringSession(input: {
  adapter: FlowBookSessionAdapter;
  createPageId?: () => string;
  createChapterId?: () => string;
}): FlowBookAuthoringSession {
  const createPageId = input.createPageId ?? (() => globalThis.crypto.randomUUID());
  const createChapterId = input.createChapterId ?? (() => globalThis.crypto.randomUUID());
  const listeners = new Set<() => void>();
  let selectionRequest = 0;
  const createdPages = new Map<string, BookPageBody>();
  const canMovePage = (pageId: string, chapterId: string | null): boolean => {
    const book = state.book;
    if (!book?.pages.some((entry) => entry.id === pageId)) return false;
    const chapter = chapterId === null ? null : book.chapters.find((entry) => entry.id === chapterId);
    if (chapter === undefined) return false;
    return true;
  };
  const deletedPages = new Map<string, BookPageComponentDetail>();
  const renamedPageIds = new Set<string>();
  // Cache page drafts independently of book organization.
  const pageSessions = new Map<
    string,
    Pick<FlowBookSessionState, "page" | "lifecycle" | "dirty"> & { baseline: BookPageComponentDetail }
  >();
  let dirtyUnit: "book" | "page" = "book";
  let state: FlowBookSessionState = {
    snapshot: null,
    book: null,
    page: null,
    lifecycle: "initial",
    dirty: false,
    dirtyUnit: null,
    saving: false,
    moveConflictPageId: null,
    dirtyPageIds: [],
  };
  const emit = () => listeners.forEach((listener) => listener());
  const set = (patch: Partial<FlowBookSessionState>) => {
    state = {
      ...state,
      ...patch,
      dirtyUnit: (patch.dirty ?? state.dirty) ? dirtyUnit : null,
    };
    state.dirtyPageIds = [
      ...[...pageSessions.entries()].filter(([id, page]) => id !== state.page?.pageId && page.dirty).map(([id]) => id),
      ...(state.dirtyUnit === "page" && state.page ? [state.page.pageId] : []),
    ];
    emit();
  };
  const replace = (snapshot: FlowBookAuthoringSnapshot) => {
    const pendingDestination =
      state.moveConflictPageId &&
      state.moveConflictPageId !== state.page?.pageId &&
      snapshot.page?.body.pageId === state.page?.pageId &&
      pageSessions.get(state.moveConflictPageId)?.lifecycle === "conflicted"
        ? state.moveConflictPageId
        : null;
    createdPages.clear();
    deletedPages.clear();
    renamedPageIds.clear();
    dirtyUnit = "book";
    set({
      snapshot,
      book: snapshot.book ? structuredClone(snapshot.book.body) : null,
      page: snapshot.page ? structuredClone(snapshot.page.body) : null,
      lifecycle: snapshot.book ? "clean" : "empty",
      dirty: false,
      saving: false,
      moveConflictPageId: pendingDestination,
    });
  };
  const canEditBook = () => !state.saving && state.lifecycle !== "conflicted" && !(state.dirty && dirtyUnit === "page");
  const rememberPage = () => {
    if (state.page && state.snapshot?.page?.body.pageId === state.page.pageId && state.dirtyUnit !== "book") {
      pageSessions.set(state.page.pageId, {
        page: state.page,
        lifecycle: state.lifecycle,
        dirty: state.dirty,
        baseline: state.snapshot.page,
      });
    }
  };
  const activate = (snapshot: FlowBookAuthoringSnapshot) => {
    rememberPage();
    const cached = snapshot.page && pageSessions.get(snapshot.page.body.pageId);
    replace(snapshot);
    if (cached?.dirty || cached?.lifecycle === "conflicted") {
      dirtyUnit = "page";
      set({
        page: cached.page,
        lifecycle: cached.lifecycle,
        dirty: cached.dirty,
        snapshot: { ...snapshot, page: cached.baseline },
      });
    }
  };
  const stagePageDeletion = (pageId: string): boolean => {
    if (!canEditBook() || !state.book || state.page?.pageId !== pageId) return false;
    if (!createdPages.delete(pageId) && state.snapshot?.page?.body.pageId === pageId) {
      deletedPages.set(pageId, state.snapshot.page);
    }
    dirtyUnit = "book";
    set({
      book: {
        ...state.book,
        pages: state.book.pages.filter((entry) => entry.id !== pageId),
      },
      page: null,
      lifecycle: "dirty",
      dirty: true,
    });
    return true;
  };
  const removeChapter = (chapterId: string): boolean => {
    if (!canEditBook() || !state.book || !state.book.chapters.some((entry) => entry.id === chapterId)) {
      return false;
    }
    const pageIds = new Set(state.book.pages.filter((entry) => entry.chapterId === chapterId).map((entry) => entry.id));
    const savedPages = new Map<string, BookPageComponentDetail>(
      [
        ...(state.snapshot?.questProjection?.pages ?? []),
        ...(state.snapshot?.questProjection?.characterPages ?? []),
      ].map((entry) => [entry.body.pageId, entry]),
    );
    if (state.snapshot?.page) savedPages.set(state.snapshot.page.body.pageId, state.snapshot.page);
    for (const pageId of pageIds) {
      if (!createdPages.has(pageId) && !savedPages.has(pageId)) {
        throw new FlowBookSessionError(
          "chapterPagesNotLoaded",
          "Couldn't load all of the chapter's pages. Reload and try again.",
        );
      }
    }
    const removedNodeIds = new Set(
      [...pageIds].flatMap(
        (pageId) => (createdPages.get(pageId) ?? savedPages.get(pageId)?.body)?.nodes.map((node) => node.id) ?? [],
      ),
    );
    const references = (state.snapshot?.nodeReferences ?? []).filter(
      (reference) => !pageIds.has(reference.sourcePageId) && removedNodeIds.has(reference.targetNodeId),
    );
    if (references.length) {
      const list = describeBlockingReferences(references);
      throw new FlowBookSessionError("deleteBlocked", `Delete blocked. Fix and save the references first: ${list}.`, {
        list,
      });
    }
    for (const pageId of pageIds) {
      if (!createdPages.delete(pageId)) deletedPages.set(pageId, savedPages.get(pageId)!);
      renamedPageIds.delete(pageId);
    }
    dirtyUnit = "book";
    set({
      book: {
        ...state.book,
        chapters: state.book.chapters.filter((entry) => entry.id !== chapterId),
        pages: state.book.pages.filter((entry) => !pageIds.has(entry.id)),
      },
      page: state.page && pageIds.has(state.page.pageId) ? null : state.page,
      lifecycle: "dirty",
      dirty: true,
    });
    return true;
  };

  const session: FlowBookAuthoringSession = {
    getState: () => state,
    getReferencePages() {
      const pages = new Map<string, BookPageBody>(
        state.snapshot?.questProjection?.pages.map((entry) => [entry.body.pageId, entry.body]) ?? [],
      );
      if (state.snapshot?.page) pages.set(state.snapshot.page.body.pageId, state.snapshot.page.body);
      for (const [id, cached] of pageSessions)
        if (cached.page && (cached.dirty || !pages.has(id))) pages.set(id, cached.page);
      for (const [id, page] of createdPages) pages.set(id, page);
      if (state.page) pages.set(state.page.pageId, state.page);
      const visible = new Set(state.book?.pages.map((page) => page.id) ?? []);
      return partitionBookPages(
        [...pages.values()].filter((page) => visible.has(page.pageId) && !deletedPages.has(page.pageId)),
      ).flowPages;
    },
    async reorderObjective(nodeId, position) {
      if (!canEditBook() || state.dirty || !state.snapshot?.questProjection || !input.adapter.reorderObjectives) return;
      const baseline = state.snapshot;
      const rows = baseline.questProjection!.pages;
      const pages = reorderQuestObjectives(
        rows.map((entry) => entry.body),
        nodeId,
        position,
      );
      const changed = pages.filter(
        (page) => JSON.stringify(page) !== JSON.stringify(rows.find((row) => row.body.pageId === page.pageId)!.body),
      );
      if (!changed.length) return;
      if (
        changed.some(
          (page) => pageSessions.get(page.pageId)?.dirty || pageSessions.get(page.pageId)?.lifecycle === "conflicted",
        )
      )
        throw new FlowBookSessionError(
          "sequenceDraftsPending",
          "Save or discard the drafts of the pages involved in the sequence first.",
        );
      const objective = pages.flatMap((page) => page.nodes).find((node) => node.id === nodeId)!;
      const quest = pages
        .flatMap((page) => page.nodes)
        .find((node) => node.id === objective.config.questRef && node.nodeType === "quest");
      if (!quest) throw new FlowBookSessionError("questNotFound", "Quest not found.");
      const impact = flowQuestImpact(baseline, changed);
      set({ saving: true, lifecycle: "saving" });
      try {
        const remote = await input.adapter.reorderObjectives(
          changed,
          String(quest.config.questKey),
          baseline,
          impact.confirmations,
        );
        for (const page of changed) pageSessions.delete(page.pageId);
        replace(remote);
      } catch (error) {
        set({ saving: false, lifecycle: "save-error" });
        throw error;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      try {
        replace(await input.adapter.load());
      } catch (error) {
        set({ lifecycle: "load-error" });
        throw error;
      }
    },
    acceptRemote(snapshot) {
      if (
        !state.dirty &&
        !state.saving &&
        (state.lifecycle !== "conflicted" || snapshot.page?.body.pageId !== state.page?.pageId)
      )
        activate(snapshot);
    },
    async openPage(pageId) {
      if (state.saving || state.dirtyUnit === "book") return false;
      const request = ++selectionRequest;
      const before = state;
      const snapshot = await input.adapter.load(pageId);
      if (request !== selectionRequest || state !== before) return false;
      activate(snapshot);
      return true;
    },
    async moveNode(nodeId, destinationPageId) {
      if (
        !input.adapter.move ||
        !state.snapshot?.page ||
        state.dirty ||
        state.saving ||
        state.lifecycle === "conflicted" ||
        destinationPageId === state.page?.pageId ||
        !state.book?.pages.some((page) => page.id === destinationPageId)
      ) {
        throw new FlowBookSessionError("saveBeforeMove", "Save or reload the pages before moving a node.");
      }
      const cached = pageSessions.get(destinationPageId);
      if (cached?.dirty || cached?.lifecycle === "conflicted")
        throw new FlowBookSessionError(
          "destinationHasChanges",
          "The destination page has changes or conflicts to resolve.",
        );
      const source = state.snapshot;
      const destination = await input.adapter.load(destinationPageId);
      if (state.snapshot !== source || state.dirty || state.saving) return;
      const move = flowNodeMoveInput(nodeId, source, destination);
      const impactSource = {
        ...source,
        questProjection: {
          book: source.book,
          quests: source.questProjection?.quests ?? [],
          storyResources: source.questProjection?.storyResources ?? [],
          characterPages: source.questProjection?.characterPages ?? [],
          pages: [
            ...(source.questProjection?.pages ?? []).filter((page) => page.body.pageId !== destinationPageId),
            gameplayPageDetail(destination.page)!,
          ],
        },
      };
      const impact = flowQuestImpact(
        impactSource,
        move.updateComponents.map((entry) => entry.input.body as FlowPageBody),
      );
      set({ saving: true, lifecycle: "saving" });
      try {
        const [nextSource, nextDestination] = await input.adapter.move(
          nodeId,
          source,
          destination,
          impact.confirmations,
        );
        pageSessions.delete(destinationPageId);
        pageSessions.delete(source.page!.body.pageId);
        if (nextDestination.page)
          pageSessions.set(destinationPageId, {
            baseline: nextDestination.page,
            page: nextDestination.page.body,
            dirty: false,
            lifecycle: "clean",
          });
        replace(nextSource);
      } catch (error) {
        const status = typeof error === "object" && error && "status" in error ? error.status : null;
        const details = typeof error === "object" && error && "details" in error ? error.details : null;
        const envelope = details && typeof details === "object" && "error" in details ? details.error : null;
        const resourceKey =
          envelope && typeof envelope === "object" && "resourceKey" in envelope ? envelope.resourceKey : null;
        if (status === 409 && destination?.page && resourceKey === destination.page.key) {
          pageSessions.set(destinationPageId, {
            baseline: destination.page,
            page: destination.page.body,
            dirty: false,
            lifecycle: "conflicted",
          });
          set({ saving: false, lifecycle: "clean", moveConflictPageId: destinationPageId });
        } else {
          set({
            saving: false,
            lifecycle: status === 409 ? "conflicted" : "save-error",
            moveConflictPageId: status === 409 ? source.page!.body.pageId : null,
          });
        }
        throw error;
      }
    },
    createFirstPage(label: string) {
      if (!canEditBook() || !state.snapshot || state.book || state.page) return null;
      const pageId = createPageId();
      dirtyUnit = "book";
      const page: FlowPageBody = {
        schemaVersion: 1,
        pageId,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      };
      set({
        book: {
          schemaVersion: 1,
          chapters: [],
          pages: [{ id: pageId, label, chapterId: null }],
        },
        page,
        lifecycle: "dirty",
        dirty: true,
      });
      createdPages.set(pageId, page);
      return pageId;
    },
    createPage(chapterId = null, label = "New page", content) {
      if (
        !canEditBook() ||
        !state.book ||
        state.book.pages.length >= FLOW_BOOK_MAX_ALL_PAGES ||
        (chapterId !== null && !state.book.chapters.some((entry) => entry.id === chapterId))
      )
        return null;
      const pageId = createPageId();
      if (state.book.pages.some((entry) => entry.id === pageId)) return null;
      const page: BookPageBody = {
        schemaVersion: 1,
        pageId,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...(content ? structuredClone(content) : {}),
      };
      if (validateCompositionPage(page).length) return null;
      dirtyUnit = "book";
      createdPages.set(pageId, page);
      set({
        book: {
          ...state.book,
          pages: [...state.book.pages, { id: pageId, label, chapterId }],
        },
        page,
        lifecycle: "dirty",
        dirty: true,
      });
      return pageId;
    },
    createChapter(label = "New chapter") {
      if (!canEditBook() || !state.book || state.book.chapters.length >= FLOW_BOOK_MAX_CHAPTERS) return null;
      const chapterId = createChapterId();
      // Persist fallback colours before adding a chapter so existing colours stay stable.
      const chapters = withChapterColors([
        ...state.book.chapters,
        { id: chapterId, label, icon: DEFAULT_CHAPTER_ICON },
      ]);
      dirtyUnit = "book";
      set({
        book: { ...state.book, chapters },
        lifecycle: "dirty",
        dirty: true,
      });
      return chapterId;
    },
    renameChapter(chapterId, label) {
      if (!canEditBook() || !state.book || !label.trim()) return false;
      const index = state.book.chapters.findIndex((entry) => entry.id === chapterId);
      if (index < 0) return false;
      const chapters = [...state.book.chapters];
      chapters[index] = { ...chapters[index]!, label };
      dirtyUnit = "book";
      set({
        book: { ...state.book, chapters },
        lifecycle: "dirty",
        dirty: true,
      });
      return true;
    },
    setChapterStyle(chapterId, style) {
      if (!canEditBook() || !state.book) return false;
      const index = state.book.chapters.findIndex((entry) => entry.id === chapterId);
      if (index < 0 || state.book.chapters[index]!.reserved) return false;
      const chapters = withChapterColors(state.book.chapters);
      chapters[index] = { ...chapters[index]!, ...style };
      dirtyUnit = "book";
      set({ book: { ...state.book, chapters }, lifecycle: "dirty", dirty: true });
      return true;
    },
    reorderChapter(chapterId, index) {
      if (!canEditBook() || !state.book) return false;
      const current = state.book.chapters.findIndex((entry) => entry.id === chapterId);
      if (current < 0) return false;
      const chapters = [...state.book.chapters];
      const [chapter] = chapters.splice(current, 1);
      chapters.splice(Math.max(0, Math.min(index, chapters.length)), 0, chapter!);
      dirtyUnit = "book";
      set({
        book: { ...state.book, chapters },
        lifecycle: "dirty",
        dirty: true,
      });
      return true;
    },
    renamePage(pageId, label) {
      if (!canEditBook() || !state.book || !label.trim()) return false;
      const index = state.book.pages.findIndex((entry) => entry.id === pageId);
      if (index < 0) return false;
      if (state.book.pages[index]!.label === label) return true;
      const pages = [...state.book.pages];
      pages[index] = { ...pages[index]!, label };
      if (state.snapshot?.book?.body.pages.find((entry) => entry.id === pageId)?.label === label)
        renamedPageIds.delete(pageId);
      else renamedPageIds.add(pageId);
      dirtyUnit = "book";
      set({ book: { ...state.book, pages }, lifecycle: "dirty", dirty: true });
      return true;
    },
    canMovePage,
    movePage(pageId, chapterId, index) {
      if (!canEditBook() || !state.book || !canMovePage(pageId, chapterId)) return false;
      const page = state.book.pages.find((entry) => entry.id === pageId);
      if (!page) return false;
      const remaining = state.book.pages.filter((entry) => entry.id !== pageId);
      const target = remaining.filter((entry) => entry.chapterId === chapterId);
      target.splice(Math.max(0, Math.min(index, target.length)), 0, {
        ...page,
        chapterId,
      });
      const byChapter = new Map<string | null, typeof target>([[chapterId, target]]);
      const group = (id: string | null) => {
        const cached = byChapter.get(id);
        if (cached) return cached;
        const entries = remaining.filter((entry) => entry.chapterId === id);
        byChapter.set(id, entries);
        return entries;
      };
      const pages = [...group(null), ...state.book.chapters.flatMap((chapter) => group(chapter.id))];
      dirtyUnit = "book";
      set({ book: { ...state.book, pages }, lifecycle: "dirty", dirty: true });
      return true;
    },
    deletePage(pageId) {
      if (!canEditBook() || !state.book || state.page?.pageId !== pageId) return null;
      const nodeCount = state.page.nodes.length;
      if (nodeCount > 0) return { deleted: false, impact: { nodeCount } };
      stagePageDeletion(pageId);
      return { deleted: true, impact: null };
    },
    confirmDeletePage(pageId) {
      return stagePageDeletion(pageId);
    },
    deleteChapter(chapterId) {
      if (!canEditBook() || !state.book) return null;
      const pages = state.book.pages.filter((entry) => entry.chapterId === chapterId);
      if (!state.book.chapters.some((entry) => entry.id === chapterId)) return null;
      if (pages.length > 0) {
        return {
          deleted: false,
          impact: {
            pageCount: pages.length,
            pageLabels: pages.map((entry) => entry.label),
          },
        };
      }
      removeChapter(chapterId);
      return { deleted: true, impact: null };
    },
    confirmDeleteChapter(chapterId) {
      return removeChapter(chapterId);
    },
    updatePage(page) {
      if (
        !state.page ||
        state.saving ||
        state.lifecycle === "conflicted" ||
        (state.dirty && dirtyUnit === "book" && !createdPages.has(page.pageId)) ||
        page.pageId !== state.page.pageId ||
        validateCompositionPage(page).length > 0
      )
        return false;
      if (!state.dirty) dirtyUnit = "page";
      if (createdPages.has(page.pageId)) {
        createdPages.set(page.pageId, structuredClone(page));
      }
      set({
        page: structuredClone(page),
        lifecycle: "dirty",
        dirty: true,
      });
      return true;
    },
    async save(createdStoryComponents = []) {
      if (!state.snapshot || !state.book || !state.dirty || state.saving || state.lifecycle === "conflicted") return;
      const book = structuredClone(state.book);
      const page = state.page ? structuredClone(state.page) : null;
      const baseline = state.snapshot;
      const impact = flowQuestImpact(
        baseline,
        partitionBookPages(dirtyUnit === "page" && page ? [page] : [...createdPages.values()]).flowPages,
        [...deletedPages.values()].map((entry) => entry.body.pageId),
      );
      set({ saving: true, lifecycle: "saving" });
      try {
        const removedPageIds = [...deletedPages.values()].map((entry) => entry.body.pageId);
        replace(
          await input.adapter.save(book, page, baseline, {
            save: dirtyUnit,
            renamedPageIds: [...renamedPageIds],
            questTransitions: impact.confirmations,
            createdStoryComponents: structuredClone(createdStoryComponents),
            createdPages: [...createdPages.values()].map((value) => structuredClone(value)),
            deletedPages: [...deletedPages.values()].map((value) => structuredClone(value)),
          }),
        );
        for (const pageId of removedPageIds) pageSessions.delete(pageId);
        if (removedPageIds.length) set({});
      } catch (error) {
        const status =
          typeof error === "object" && error && "status" in error ? (error as { status?: unknown }).status : null;
        set({
          saving: false,
          dirty: true,
          lifecycle: status === 409 ? "conflicted" : "save-error",
        });
        throw error;
      }
    },
    discardChanges() {
      if (state.saving || !state.snapshot) return;
      if (state.page) {
        pageSessions.delete(state.page.pageId);
      }
      replace(state.snapshot);
    },
    async reload(pageId) {
      if (state.saving) return;
      const conflictPageId = state.moveConflictPageId;
      if (conflictPageId && conflictPageId !== state.page?.pageId && (!pageId || pageId === state.page?.pageId)) {
        const latest = await input.adapter.load(conflictPageId);
        if (latest.page)
          pageSessions.set(conflictPageId, {
            baseline: latest.page,
            page: latest.page.body,
            dirty: false,
            lifecycle: "clean",
          });
        set({ moveConflictPageId: null });
        return;
      }
      const destination = pageId === undefined ? state.snapshot?.page?.body.pageId : pageId;
      const latest = await input.adapter.load(destination);
      if (latest.page?.body.pageId !== state.page?.pageId) rememberPage();
      if (latest.page) pageSessions.delete(latest.page.body.pageId);
      replace(latest);
    },
  };
  return session;
}
