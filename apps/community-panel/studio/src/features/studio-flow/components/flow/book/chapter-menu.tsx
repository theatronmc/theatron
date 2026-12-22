import { useTranslations } from "next-intl";
import { useRef } from "react";
import { BookUp, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CHAPTER_COLORS,
  CHAPTER_ICONS,
  DEFAULT_CHAPTER_ICON,
  type ChapterColor,
  type ChapterIcon,
  type ChapterStyle,
} from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import type { BookState } from "@/features/studio-flow/components/flow/book/flow-book-view-model";
import { CHAPTER_ICON_COMPONENTS } from "@/features/studio-flow/components/flow/book/flow-book-view-model";

export function ChapterMenu({
  chapter,
  color,
  editingDisabled,
  exportBlockedReason,
  onRename,
  onCreate,
  onStyle,
  onExport,
  onDelete,
}: Readonly<{
  chapter: BookState["chapters"][number];
  color: string | undefined;
  editingDisabled: boolean;
  exportBlockedReason: string | null;
  onRename: () => void;
  onCreate?: () => void;
  onStyle: (style: ChapterStyle) => void;
  onExport?: () => void;
  onDelete?: () => void;
}>) {
  const t = useTranslations("FlowBook");
  // Keep focus on the rename input as the menu closes.
  const renaming = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground opacity-0 transition-opacity group-hover/chapter:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          aria-label={t("sidebar.chapterActions", { name: chapter.label })}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (renaming.current) event.preventDefault();
          renaming.current = false;
        }}
      >
        <DropdownMenuItem
          disabled={editingDisabled}
          onSelect={() => {
            renaming.current = true;
            onRename();
          }}
        >
          <Pencil /> {t("sidebar.rename")}
        </DropdownMenuItem>
        {onCreate ? (
          <DropdownMenuItem disabled={editingDisabled} onSelect={onCreate}>
            <Plus /> {t("sidebar.newPage")}
          </DropdownMenuItem>
        ) : null}
        {chapter.reserved ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("sidebar.color")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              className="flex flex-wrap gap-1 px-1 pb-1"
              value={color}
              onValueChange={(value) => onStyle({ color: value as ChapterColor })}
            >
              {CHAPTER_COLORS.map((name) => (
                <DropdownMenuRadioItem
                  key={name}
                  value={name}
                  disabled={editingDisabled}
                  aria-label={t(`sidebar.colors.${name}`)}
                  title={t(`sidebar.colors.${name}`)}
                  className="size-8 justify-center rounded-full p-0 data-[state=checked]:ring-2 data-[state=checked]:ring-foreground [&>span:first-child]:hidden"
                >
                  <span className="size-4 rounded-full" style={{ background: `var(--chapter-${name})` }} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuLabel>{t("sidebar.icon")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              className="flex flex-wrap gap-1 px-1 pb-1"
              value={chapter.icon ?? DEFAULT_CHAPTER_ICON}
              onValueChange={(value) => onStyle({ icon: value as ChapterIcon })}
            >
              {CHAPTER_ICONS.map((name) => {
                const Icon = CHAPTER_ICON_COMPONENTS[name];
                return (
                  <DropdownMenuRadioItem
                    key={name}
                    value={name}
                    disabled={editingDisabled}
                    aria-label={t(`sidebar.icons.${name}`)}
                    title={t(`sidebar.icons.${name}`)}
                    className="size-8 justify-center rounded-sm p-0 data-[state=checked]:ring-2 data-[state=checked]:ring-foreground [&>span:first-child]:hidden"
                  >
                    <Icon />
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </>
        )}
        <DropdownMenuSeparator />
        {onExport ? (
          // Keep the disabled export item hoverable so it can show the reason.
          <DropdownMenuItem
            aria-disabled={exportBlockedReason ? true : undefined}
            title={exportBlockedReason ?? undefined}
            className={cn(exportBlockedReason && "text-muted-foreground/60 cursor-not-allowed")}
            onSelect={(event) => {
              if (exportBlockedReason) event.preventDefault();
              else onExport();
            }}
          >
            <BookUp /> {t("sidebar.exportToLibrary")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem variant="destructive" disabled={editingDisabled || !onDelete} onSelect={onDelete}>
          <Trash2 /> {t("sidebar.deleteChapterLabel", { name: chapter.label })}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
