import Link from "@/components/navigation/guarded-link";
import { useTranslations } from "next-intl";
import { type DragEvent, useState } from "react";
import { ChevronDown, Database, FolderClosed, Plus, Workflow } from "lucide-react";
import { Collapsible } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";
import { DEFAULT_CHAPTER_ICON, NPC_CHAPTER, chapterColors, type ChapterStyle } from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import { CHAPTER_ICON_COMPONENTS, RESERVED_ICONS, type BookState, chapterStyle } from "@/features/studio-flow/components/flow/book/flow-book-view-model";
import { PageGroup } from "@/features/studio-flow/components/flow/book/page-group";
import { ChapterMenu } from "@/features/studio-flow/components/flow/book/chapter-menu";

export function FlowBookSidebar({
  book,
  serverId,
  selectedPageId,
  dirtyPageIds,
  session,
  activeDestination = "pages",
  editingDisabled,
  onSelect,
  onCreate,
  onCreateChapter,
  onDeleteChapter,
  onExportChapter,
  exportBlockedReason = null,
  onMovePage,
  onPrepareEdit,
  onCommitEdit,
}: {
  book: BookState | null;
  serverId: string;
  selectedPageId: string | null;
  dirtyPageIds: string[];
  session?: FlowBookAuthoringSession;
  activeDestination?: "pages" | "variables";
  editingDisabled: boolean;
  onSelect: (pageId: string, nodeId?: string) => void;
  onCreate?: (chapterId: string | null) => void | Promise<void>;
  onCreateChapter?: () => void | Promise<void>;
  onDeleteChapter?: (chapterId: string) => void;
  onExportChapter?: (chapter: { id: string; label: string }) => void;
  /** A disabled reason to show on the export button, or `null` when export is available. */
  exportBlockedReason?: string | null;
  onMovePage?: (
    pageId: string,
    chapterId: string | null,
    index: number,
  ) => void | Promise<void>;
  onPrepareEdit?: () => Promise<boolean>;
  onCommitEdit?: () => Promise<void>;
}) {
  const t = useTranslations("FlowBook");
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [collapsedChapterIds, setCollapsedChapterIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const colors = chapterColors(book?.chapters ?? []);
  const startRename = async (chapterId: string) => {
    if (onPrepareEdit && (await onPrepareEdit())) setEditingChapterId(chapterId);
  };
  const styleChapter = async (chapterId: string, style: ChapterStyle) => {
    if (onPrepareEdit && !(await onPrepareEdit())) return;
    if (session?.setChapterStyle(chapterId, style)) await onCommitEdit?.();
  };
  const toggleChapter = (chapterId: string) => {
    setCollapsedChapterIds((current) => {
      const next = new Set(current);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };
  const ungroupedPages =
    book?.pages.filter((entry) => entry.chapterId === null) ?? [];
  const dropKey = (chapterId: string | null, index: number) =>
    `${chapterId ?? "ungrouped"}:${index}`;
  const startPageDrag = (event: DragEvent<HTMLElement>, pageId: string) => {
    setDraggedPageId(pageId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", pageId);
  };
  const finishPageDrag = () => {
    setDraggedPageId(null);
    setDropTarget(null);
  };
  const draggedInto = (chapterId: string | null) =>
    draggedPageId !== null && (session?.canMovePage(draggedPageId, chapterId) ?? true) ? draggedPageId : null;
  const moveDraggedPage = (
    event: DragEvent<HTMLElement>,
    chapterId: string | null,
    index: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!draggedPageId) return;
    void onMovePage?.(draggedPageId, chapterId, index);
    finishPageDrag();
  };

  return (
    <nav
      aria-label={t("sidebar.navLabel")}
      data-tour="flow-pages"
      className="group relative z-20 flex w-72 shrink-0 overflow-hidden bg-surface-raised"
    >
      <div className="flex min-h-0 min-w-72 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 px-2.5">
          <span
            data-flow-sidebar-icon
            className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-2xl"
          >
            <Workflow className="size-4" aria-hidden />
          </span>
          <span className="text-sm font-semibold">{t("sidebar.pages")}</span>
        </div>
        <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto p-3 [--scroll-fade-bottom:0.75rem] [--scroll-fade-top:0.75rem]">
          <Button
            asChild
            variant="ghost"
            className={cn(
              "bg-background/35 mb-4 w-full justify-start gap-2 rounded-[28px] border border-transparent px-3 hover:bg-overlay",
              activeDestination === "variables" &&
                "border-primary/70 bg-overlay",
            )}
            aria-current={
              activeDestination === "variables" ? "page" : undefined
            }
            data-tour="flow-story-state"
          >
            <Link href={`/workspace/servers/${serverId}/studio/flow/variables`}>
              <span className="bg-overlay text-muted-foreground grid size-6 place-items-center rounded-sm">
                <Database className="size-3.5" aria-hidden />
              </span>
              {t("sidebar.variables")}
            </Link>
          </Button>
          {book ? (
            <>
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <FolderClosed className="text-primary size-3.5" aria-hidden />
                  <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">
                    {t("sidebar.chapters")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("sidebar.createChapter")}
                  onClick={() => void onCreateChapter?.()}
                  disabled={editingDisabled || !onCreateChapter}
                >
                  <Plus />
                </Button>
              </div>
              <PageGroup
                chapterId={null}
                groupLabel={t("sidebar.noChapter")}
                pages={ungroupedPages}
                selectedPageId={selectedPageId}
                dirtyPageIds={dirtyPageIds}
                dragDisabled={editingDisabled}
                draggedPageId={draggedInto(null)}
                dropTarget={dropTarget}
                dropKey={dropKey}
                onDropTarget={setDropTarget}
                onDragStart={startPageDrag}
                onDragEnd={finishPageDrag}
                onDrop={moveDraggedPage}
                onSelect={onSelect}
              />
              {book.chapters.map((chapter) => {
                const pages = book.pages.filter(
                  (entry) => entry.chapterId === chapter.id,
                );
                const collapsed = collapsedChapterIds.has(chapter.id);
                const color = chapter.reserved ? "chapter-reserved" : `chapter-${colors.get(chapter.id)}`;
                const ChapterIconComponent = chapter.reserved
                  ? RESERVED_ICONS[chapter.reserved]
                  : CHAPTER_ICON_COMPONENTS[chapter.icon ?? DEFAULT_CHAPTER_ICON];
                return (
                  <section key={chapter.id} className="mt-4" style={chapterStyle(`var(--${color})`)}>
                    <div
                      data-chapter-drop-target={chapter.id}
                      className={cn(
                        "group/chapter flex items-center gap-2 rounded-xs transition-colors",
                        draggedInto(chapter.id) &&
                          dropTarget === dropKey(chapter.id, pages.length) &&
                          "bg-primary/10 text-primary",
                      )}
                      onDragOver={(event) => {
                        if (!draggedInto(chapter.id)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDropTarget(dropKey(chapter.id, pages.length));
                      }}
                      onDrop={(event) =>
                        moveDraggedPage(event, chapter.id, pages.length)
                      }
                    >
                      <span
                        className="grid size-6 shrink-0 place-items-center rounded-sm bg-[color-mix(in_oklch,var(--chapter)_18%,transparent)] text-[var(--chapter)]"
                        data-chapter-tile={color}
                        aria-hidden
                      >
                        <ChapterIconComponent className="size-3.5" data-npc-chapter-icon={chapter.reserved === NPC_CHAPTER ? "" : undefined} />
                      </span>
                      {editingChapterId === chapter.id ? (
                        <Input
                          autoFocus
                          aria-label={t("sidebar.chapterNameLabel", { name: chapter.label })}
                          value={chapter.label}
                          disabled={editingDisabled}
                          maxLength={160}
                          onInput={(event) =>
                            session?.renameChapter(
                              chapter.id,
                              event.currentTarget.value,
                            )
                          }
                          onBlur={(event) => {
                            session?.renameChapter(
                              chapter.id,
                              event.currentTarget.value.trim(),
                            );
                            setEditingChapterId(null);
                            void onCommitEdit?.();
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              event.currentTarget.blur();
                            if (event.key === "Escape")
                              event.currentTarget.blur();
                          }}
                          className="h-8 min-w-0 rounded-none border-x-0 border-t-0 bg-transparent px-1 font-semibold shadow-none focus-visible:border-primary focus-visible:ring-0"
                        />
                      ) : (
                        <button
                          type="button"
                          className="text-foreground min-w-0 flex-1 cursor-text truncate px-1 text-left text-sm font-semibold"
                          onClick={() => void startRename(chapter.id)}
                          disabled={editingDisabled}
                          title={t("sidebar.clickToRename")}
                        >
                          {chapter.label}
                        </button>
                      )}
                      <ChapterMenu
                        chapter={chapter}
                        color={colors.get(chapter.id)}
                        editingDisabled={editingDisabled}
                        exportBlockedReason={exportBlockedReason}
                        onRename={() => void startRename(chapter.id)}
                        onCreate={onCreate && (() => void onCreate(chapter.id))}
                        onStyle={(style) => void styleChapter(chapter.id, style)}
                        onExport={onExportChapter && (() => onExportChapter({ id: chapter.id, label: chapter.label }))}
                        onDelete={onDeleteChapter && (() => onDeleteChapter(chapter.id))}
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-foreground hover:bg-transparent"
                        aria-label={t(collapsed ? "sidebar.expandChapter" : "sidebar.collapseChapter", { name: chapter.label })}
                        aria-expanded={!collapsed}
                        onClick={() => toggleChapter(chapter.id)}
                      >
                        <ChevronDown className={cn("transition-transform", collapsed && "-rotate-90")} />
                      </Button>
                    </div>
                    <Collapsible open={!collapsed} lazy>
                      <PageGroup
                        chapterId={chapter.id}
                        reserved={chapter.reserved}
                        groupLabel={chapter.label}
                        pages={pages}
                        selectedPageId={selectedPageId}
                        dirtyPageIds={dirtyPageIds}
                        dragDisabled={editingDisabled}
                        draggedPageId={draggedInto(chapter.id)}
                        dropTarget={dropTarget}
                        dropKey={dropKey}
                        onDropTarget={setDropTarget}
                        onDragStart={startPageDrag}
                        onDragEnd={finishPageDrag}
                        onDrop={moveDraggedPage}
                        onSelect={onSelect}
                      />
                    </Collapsible>
                  </section>
                );
              })}
            </>
          ) : (
            <p className="text-muted-foreground px-1 py-4 text-xs">
              {t("sidebar.noPagesYet")}
            </p>
          )}
        </div>
      </div>
    </nav>
  );
}
