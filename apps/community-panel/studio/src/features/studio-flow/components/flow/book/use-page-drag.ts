import { type DragEvent, useState } from "react";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";

export function usePageDrag({
  session,
  onMovePage,
}: Readonly<{
  session?: FlowBookAuthoringSession;
  onMovePage?: (pageId: string, chapterId: string | null, index: number) => void | Promise<void>;
}>) {
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dropKey = (chapterId: string | null, index: number) => `${chapterId ?? "ungrouped"}:${index}`;
  const finish = () => {
    setDraggedPageId(null);
    setDropTarget(null);
  };
  const draggedInto = (chapterId: string | null) =>
    draggedPageId !== null && (session?.canMovePage(draggedPageId, chapterId) ?? true) ? draggedPageId : null;
  const drop = (event: DragEvent<HTMLElement>, chapterId: string | null, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    if (!draggedPageId) return;
    void onMovePage?.(draggedPageId, chapterId, index);
    finish();
  };
  const groupProps = (chapterId: string | null) => ({
    draggedPageId: draggedInto(chapterId),
    dropTarget,
    dropKey,
    onDropTarget: setDropTarget,
    onDragStart: (event: DragEvent<HTMLElement>, pageId: string) => {
      setDraggedPageId(pageId);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", pageId);
    },
    onDragEnd: finish,
    onDrop: drop,
  });
  return { groupProps, draggedInto, dropTarget, dropKey, setDropTarget, drop };
}

export type PageDrag = ReturnType<typeof usePageDrag>;
