import { useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { Collapsible } from "@apeyron-engineering/shared-components/motion";
import { DEFAULT_CHAPTER_ICON, NPC_CHAPTER, type ChapterStyle } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import { ChapterMenu } from "@/features/studio-flow/components/flow/book/chapter-menu";
import {
  CHAPTER_ICON_COMPONENTS,
  RESERVED_ICONS,
  type BookState,
  chapterStyle,
} from "@/features/studio-flow/components/flow/book/flow-book-view-model";
import { InlineNameInput } from "@/features/studio-flow/components/flow/book/inline-name-input";
import { PageGroup } from "@/features/studio-flow/components/flow/book/page-group";
import type { PageDrag } from "@/features/studio-flow/components/flow/book/use-page-drag";

export function ChapterSection({
  chapter,
  color,
  pages,
  collapsed,
  searching,
  editing,
  editingDisabled,
  narrow,
  selectedPageId,
  dirtyPageIds,
  drag,
  onSelect,
  onDeleteSelected,
  onToggle,
  onStartRename,
  onRename,
  onFinishRename,
  onCreate,
  onStyle,
  onDelete,
}: Readonly<{
  chapter: BookState["chapters"][number];
  color: string | undefined;
  pages: BookState["pages"];
  collapsed: boolean;
  searching: boolean;
  editing: boolean;
  editingDisabled: boolean;
  narrow: boolean;
  selectedPageId: string | null;
  dirtyPageIds: string[];
  drag: PageDrag;
  onSelect: (pageId: string) => void;
  onDeleteSelected?: () => void;
  onToggle: () => void;
  onStartRename: () => void;
  onRename: (label: string) => void;
  onFinishRename: (label: string) => void;
  onCreate?: () => void;
  onStyle: (style: ChapterStyle) => void;
  onDelete?: () => void;
}>) {
  const t = useTranslations("FlowBook");
  const tone = chapter.reserved ? "chapter-reserved" : `chapter-${color}`;
  const Icon = chapter.reserved
    ? RESERVED_ICONS[chapter.reserved]
    : CHAPTER_ICON_COMPONENTS[chapter.icon ?? DEFAULT_CHAPTER_ICON];
  const dragged = drag.draggedInto(chapter.id);
  const endKey = drag.dropKey(chapter.id, pages.length);
  return (
    <section className="mt-4" style={chapterStyle(`var(--${tone})`)}>
      <div
        data-chapter-drop-target={chapter.id}
        className={cn(
          "group/chapter flex h-9 items-center gap-2 rounded-xs transition-colors",
          dragged && drag.dropTarget === endKey && "bg-primary/10 text-primary",
        )}
        onDragOver={(event) => {
          if (!dragged) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          drag.setDropTarget(endKey);
        }}
        onDrop={(event) => drag.drop(event, chapter.id, pages.length)}
      >
        <span
          className="grid size-6 shrink-0 place-items-center rounded-sm bg-[color-mix(in_oklch,var(--chapter)_18%,transparent)] text-[var(--chapter)]"
          data-chapter-tile={tone}
          aria-hidden
        >
          <Icon className="size-3.5" data-npc-chapter-icon={chapter.reserved === NPC_CHAPTER ? "" : undefined} />
        </span>
        {editing ? (
          <InlineNameInput
            label={t("sidebar.chapterNameLabel", { name: chapter.label })}
            value={chapter.label}
            disabled={editingDisabled}
            onRename={onRename}
            onFinish={onFinishRename}
            className="flex-1 px-1"
          />
        ) : (
          <button
            type="button"
            className="text-foreground min-w-0 flex-1 cursor-text truncate px-1 text-left text-sm font-semibold"
            onClick={onStartRename}
            disabled={editingDisabled}
            title={t("sidebar.clickToRename")}
          >
            {chapter.label}
          </button>
        )}
        <ChapterMenu
          chapter={chapter}
          color={color}
          editingDisabled={editingDisabled}
          narrow={narrow}
          onRename={onStartRename}
          onCreate={onCreate}
          onStyle={onStyle}
          onDelete={onDelete}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground hover:bg-transparent"
          aria-label={t(collapsed ? "sidebar.expandChapter" : "sidebar.collapseChapter", { name: chapter.label })}
          aria-expanded={!collapsed}
          disabled={searching}
          onClick={onToggle}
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
          dragDisabled={editingDisabled || searching}
          {...drag.groupProps(chapter.id)}
          onSelect={onSelect}
          onDeleteSelected={onDeleteSelected}
        />
      </Collapsible>
    </section>
  );
}
