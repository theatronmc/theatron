import { useTranslations } from "next-intl";
import { type DragEvent } from "react";
import { FileText, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { type ReservedChapter } from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import { type BookState, chapterStyle } from "@/features/studio-flow/components/flow/book/flow-book-view-model";
import { RESERVED_ICONS } from "@/features/studio-flow/components/flow/book/flow-book-view-model";

export function PageGroup({
  chapterId,
  reserved,
  groupLabel,
  pages,
  selectedPageId,
  dirtyPageIds,
  dragDisabled,
  draggedPageId,
  dropTarget,
  dropKey,
  onDropTarget,
  onDragStart,
  onDragEnd,
  onDrop,
  onSelect,
  onDeleteSelected,
}: Readonly<{
  chapterId: string | null;
  reserved?: ReservedChapter;
  groupLabel: string;
  pages: BookState["pages"];
  selectedPageId: string | null;
  dirtyPageIds: string[];
  dragDisabled: boolean;
  draggedPageId: string | null;
  dropTarget: string | null;
  dropKey: (chapterId: string | null, index: number) => string;
  onDropTarget: (target: string) => void;
  onDragStart: (event: DragEvent<HTMLElement>, pageId: string) => void;
  onDragEnd: () => void;
  onDrop: (event: DragEvent<HTMLElement>, chapterId: string | null, index: number) => void;
  onSelect: (pageId: string) => void;
  onDeleteSelected?: () => void;
}>) {
  const t = useTranslations("FlowBook");
  const endDropKey = dropKey(chapterId, pages.length);
  const KindIcon = reserved ? RESERVED_ICONS[reserved] : FileText;
  return (
    <section
      className={
        chapterId ? "ml-[11px] mt-1 border-l-2 border-[color-mix(in_oklch,var(--chapter)_45%,transparent)] pl-2" : ""
      }
      style={chapterId ? undefined : chapterStyle("var(--foreground)")}
    >
      {chapterId === null && pages.length > 0 ? (
        <p className="text-muted-foreground mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider">
          {t("sidebar.noChapter")}
        </p>
      ) : null}
      <div className="grid gap-0.5">
        {pages.map((page, index) => {
          const pageDropKey = dropKey(chapterId, index);
          const dirty = dirtyPageIds.includes(page.id);
          const canDelete = page.id === selectedPageId && onDeleteSelected;
          return (
            <div
              key={page.id}
              data-page-id={page.id}
              draggable={!dragDisabled}
              className={cn(
                "group/page relative rounded-xs transition-[background-color,box-shadow,opacity]",
                page.id === draggedPageId && "opacity-40",
                draggedPageId && dropTarget === pageDropKey && page.id !== draggedPageId && "ring-2 ring-primary/60",
              )}
              onDragStart={(event) => onDragStart(event, page.id)}
              onDragEnd={onDragEnd}
              onDragOver={(event) => {
                if (!draggedPageId || page.id === draggedPageId) return;
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = "move";
                onDropTarget(pageDropKey);
              }}
              onDrop={(event) => onDrop(event, chapterId, index)}
            >
              <Button
                className={cn(
                  "w-full min-w-0 justify-start rounded-xs px-2 hover:bg-transparent",
                  page.id === selectedPageId
                    ? "text-foreground hover:text-foreground bg-[color-mix(in_oklch,var(--chapter)_16%,transparent)] hover:bg-[color-mix(in_oklch,var(--chapter)_16%,transparent)]"
                    : "text-muted-foreground hover:text-foreground",
                  canDelete && "pr-9",
                )}
                variant="ghost"
                aria-label={t("sidebar.openPage", { name: page.label })}
                aria-description={dirty ? t("sidebar.unsavedChanges") : undefined}
                aria-pressed={page.id === selectedPageId}
                onClick={() => onSelect(page.id)}
                title={t("sidebar.dragToMove")}
              >
                <KindIcon
                  className={cn("size-4 shrink-0", page.id === selectedPageId && "text-[var(--chapter)]")}
                  aria-hidden
                />
                <span className="truncate">{page.label}</span>
                {dirty && <span aria-hidden className="bg-status-warning size-2 shrink-0 rounded-full" />}
              </Button>
              {canDelete ? (
                <IconButton
                  size="xs"
                  aria-label={t("header.deletePageLabel", { name: page.label })}
                  className="absolute top-1/2 right-1 -translate-y-1/2 pointer-fine:opacity-0 pointer-fine:group-hover/page:opacity-100 pointer-fine:focus-visible:opacity-100"
                  onClick={onDeleteSelected}
                >
                  <Trash2 />
                </IconButton>
              ) : null}
            </div>
          );
        })}
        <div
          aria-label={t("sidebar.movePageTo", { name: groupLabel })}
          className={cn(
            "grid rounded-xs text-center text-[10px] font-medium transition-[height,background-color,border-color,color]",
            draggedPageId
              ? "mt-1 h-7 place-items-center border border-dashed border-border text-muted-foreground"
              : "h-0",
            draggedPageId && dropTarget === endDropKey && "border-primary bg-primary/10 text-primary",
          )}
          onDragOver={(event) => {
            if (!draggedPageId) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            onDropTarget(endDropKey);
          }}
          onDrop={(event) => onDrop(event, chapterId, pages.length)}
        >
          {draggedPageId ? t("sidebar.moveHere") : null}
        </div>
      </div>
    </section>
  );
}
