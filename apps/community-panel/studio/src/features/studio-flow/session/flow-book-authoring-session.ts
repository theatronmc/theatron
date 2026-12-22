import type {
  BookPageBody,
  ChapterStyle,
  BookPageComponentDetail,
  CreateCompositionComponentInput,
  FlowBookBody,
  FlowPageBody,
} from "@apeyron-engineering/shared-types";
import type { QuestTransitionConfirmation } from "@/features/authoring-kernel/public";
import type { FlowBookAuthoringSnapshot } from "@/features/studio-flow/codec/flow-book-projection";
import { createFlowBookChapterCommands } from "@/features/studio-flow/session/flow-book-chapter-commands";
import { createFlowBookNodeCommands } from "@/features/studio-flow/session/flow-book-node-commands";
import { createFlowBookPageCommands } from "@/features/studio-flow/session/flow-book-page-commands";
import { createFlowBookPersistenceCommands } from "@/features/studio-flow/session/flow-book-persistence-commands";
import { createFlowBookSessionStore } from "@/features/studio-flow/session/flow-book-session-store";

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
  const store = createFlowBookSessionStore();
  return {
    getState: () => store.state,
    subscribe(listener) {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    ...createFlowBookPersistenceCommands(store, input.adapter),
    ...createFlowBookNodeCommands(store, input.adapter),
    ...createFlowBookPageCommands(store, createPageId),
    ...createFlowBookChapterCommands(store, createChapterId),
  };
}
