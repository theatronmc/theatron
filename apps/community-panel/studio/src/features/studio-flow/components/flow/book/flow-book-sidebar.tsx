import Link from "@/components/navigation/guarded-link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Database, PanelLeftClose, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { WorkspacePanel } from "@/components/ui/workspace-surface";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";
import { chapterColors, type ChapterStyle } from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import type { BookState } from "@/features/studio-flow/components/flow/book/flow-book-view-model";
import { ChapterSection } from "@/features/studio-flow/components/flow/book/chapter-section";
import { searchFlowPages } from "@/features/studio-flow/components/flow/book/flow-page-search";
import { PageGroup } from "@/features/studio-flow/components/flow/book/page-group";
import { usePageDrag } from "@/features/studio-flow/components/flow/book/use-page-drag";

export function FlowBookSidebar({
  book,
  serverId,
  selectedPageId,
  dirtyPageIds,
  session,
  activeDestination = "pages",
  editingDisabled,
  id,
  className,
  narrow = false,
  onClose,
  onSelect,
  onCreate,
  onCreateChapter,
  onDeleteChapter,
  onDeleteSelectedPage,
  onMovePage,
  onPrepareEdit,
  onCommitEdit,
}: Readonly<{
  book: BookState | null;
  serverId: string;
  selectedPageId: string | null;
  dirtyPageIds: string[];
  session?: FlowBookAuthoringSession;
  activeDestination?: "pages" | "variables";
  editingDisabled: boolean;
  id?: string;
  className?: string;
  narrow?: boolean;
  onClose?: () => void;
  onSelect: (pageId: string, nodeId?: string) => void;
  onCreate?: (chapterId: string | null) => Promise<boolean>;
  onCreateChapter?: () => void | Promise<void>;
  onDeleteChapter?: (chapterId: string) => void;
  onDeleteSelectedPage?: () => void;
  onMovePage?: (pageId: string, chapterId: string | null, index: number) => void | Promise<void>;
  onPrepareEdit?: () => Promise<boolean>;
  onCommitEdit?: () => Promise<void>;
}>) {
  const t = useTranslations("FlowBook");
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [collapsedChapterIds, setCollapsedChapterIds] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const drag = usePageDrag({ session, onMovePage });
  const colors = chapterColors(book?.chapters ?? []);
  const found = book ? searchFlowPages(book, query, editingChapterId) : null;
  const deleteSelected = editingDisabled ? undefined : onDeleteSelectedPage;
  const startRename = async (chapterId: string) => {
    if (onPrepareEdit && (await onPrepareEdit())) setEditingChapterId(chapterId);
  };
  const styleChapter = async (chapterId: string, style: ChapterStyle) => {
    if (onPrepareEdit && !(await onPrepareEdit())) return;
    if (session?.setChapterStyle(chapterId, style)) await onCommitEdit?.();
  };
  const createPage = async (chapterId: string | null) => {
    if (!(await onCreate?.(chapterId))) return;
    setQuery("");
    setCollapsedChapterIds((current) => new Set([...current].filter((entry) => entry !== chapterId)));
  };
  const toggleChapter = (chapterId: string) => {
    setCollapsedChapterIds((current) => {
      const next = new Set(current);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };

  const heading = (
    <>
      <div className="flex h-14 items-center gap-2 px-3">
        <strong className="text-title-3 min-w-0 flex-1 truncate pl-1">{t("sidebar.pages")}</strong>
        {onCreate ? (
          <IconButton
            size="sm"
            variant="secondary"
            aria-label={t("sidebar.newPage")}
            disabled={editingDisabled}
            onClick={() => void createPage(null)}
          >
            <Plus />
          </IconButton>
        ) : null}
        {onClose ? (
          <IconButton size="sm" aria-label={t("sidebar.close")} onClick={onClose}>
            <PanelLeftClose />
          </IconButton>
        ) : null}
      </div>
      {onClose ? (
        <div className="px-3 pb-3">
          <Input
            size="sm"
            leading={<Search aria-hidden />}
            aria-label={t("sidebar.search")}
            placeholder={t("sidebar.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      ) : null}
      <div className="px-3">
        <Button
          asChild
          size="sm"
          variant="secondary"
          className={cn("w-full", activeDestination === "variables" && "bg-overlay")}
          aria-current={activeDestination === "variables" ? "page" : undefined}
          data-tour="flow-story-state"
        >
          <Link href={`/workspace/servers/${serverId}/studio/flow/variables`}>
            <Database aria-hidden />
            {t("sidebar.variables")}
          </Link>
        </Button>
      </div>
    </>
  );

  return (
    <WorkspacePanel
      as="nav"
      id={id}
      aria-label={t("sidebar.navLabel")}
      data-slot="flow-pages"
      data-tour="flow-pages"
      className={cn("w-72 shrink-0", className)}
      heading={heading}
      bodyClassName="scroll-fade-y px-3 py-3 [--scroll-fade-bottom:0.75rem] [--scroll-fade-top:0.75rem]"
    >
      {found?.noMatches ? (
        <p role="status" className="text-muted-foreground px-1 pb-3 text-xs">
          {t("sidebar.noMatches")}
        </p>
      ) : null}
      {found ? (
        <>
          <div className="flex items-center justify-between gap-2 px-1">
            <p className="type-overline text-muted-foreground">{t("sidebar.chapters")}</p>
            <IconButton
              size="xs"
              aria-label={t("sidebar.createChapter")}
              onClick={() => void onCreateChapter?.()}
              disabled={editingDisabled || !onCreateChapter}
            >
              <Plus />
            </IconButton>
          </div>
          {found.chapters.map((chapter) => (
            <ChapterSection
              key={chapter.id}
              chapter={chapter}
              color={colors.get(chapter.id)}
              pages={found.pages.filter((entry) => entry.chapterId === chapter.id)}
              collapsed={!found.searching && collapsedChapterIds.has(chapter.id)}
              searching={found.searching}
              editing={editingChapterId === chapter.id}
              editingDisabled={editingDisabled}
              narrow={narrow}
              selectedPageId={selectedPageId}
              dirtyPageIds={dirtyPageIds}
              drag={drag}
              onSelect={onSelect}
              onDeleteSelected={deleteSelected}
              onToggle={() => toggleChapter(chapter.id)}
              onStartRename={() => void startRename(chapter.id)}
              onRename={(label) => session?.renameChapter(chapter.id, label)}
              onFinishRename={(label) => {
                session?.renameChapter(chapter.id, label);
                setEditingChapterId(null);
                void onCommitEdit?.();
              }}
              onCreate={onCreate && (() => void createPage(chapter.id))}
              onStyle={(style) => void styleChapter(chapter.id, style)}
              onDelete={onDeleteChapter && (() => onDeleteChapter(chapter.id))}
            />
          ))}
          <div className="mt-4">
            <PageGroup
              chapterId={null}
              groupLabel={t("sidebar.noChapter")}
              pages={found.pages.filter((entry) => entry.chapterId === null)}
              selectedPageId={selectedPageId}
              dirtyPageIds={dirtyPageIds}
              dragDisabled={editingDisabled || found.searching}
              {...drag.groupProps(null)}
              onSelect={onSelect}
              onDeleteSelected={deleteSelected}
            />
          </div>
        </>
      ) : (
        <p className="text-muted-foreground px-1 py-4 text-xs">{t("sidebar.noPagesYet")}</p>
      )}
    </WorkspacePanel>
  );
}
