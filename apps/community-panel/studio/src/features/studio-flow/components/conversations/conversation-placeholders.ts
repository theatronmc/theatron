import { useMemo } from "react";
import { useTranslations } from "next-intl";
import {
  CONVERSATION_PLACEHOLDERS,
  isConversationPlaceholder,
  STORY_TEXT_CONTEXT,
  storyTextHighlightRanges,
  type ConversationPlaceholder,
} from "@apeyron-engineering/shared-types";
import {
  $createParagraphNode,
  $createRangeSelection,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type LexicalNode,
} from "lexical";
import type { PlaceholderChip } from "@/features/studio-flow/components/flow/placeholder-chips";

/** Insert at the caret or supplied drop position, preserving that run’s formatting. Default to the end of the editor. */
export function $insertConversationPlaceholder(token: string, at?: { node: LexicalNode | null; offset: number }): void {
  if (at && $isTextNode(at.node)) {
    const offset = Math.min(at.offset, at.node.getTextContentSize());
    const drop = $createRangeSelection();
    drop.anchor.set(at.node.getKey(), offset, "text");
    drop.focus.set(at.node.getKey(), offset, "text");
    drop.setFormat(at.node.getFormat());
    drop.setStyle(at.node.getStyle());
    $setSelection(drop);
    drop.insertText(token);
    return;
  }
  const selection = $getSelection();
  if ($isRangeSelection(selection)) {
    selection.insertText(token);
    return;
  }
  const root = $getRoot();
  if (root.getChildrenSize() === 0) root.append($createParagraphNode());
  const last = root.getLastDescendant();
  if (!$isTextNode(last)) {
    root.selectEnd().insertText(token);
    return;
  }
  // A programmatic selection needs the run’s format and style copied explicitly.
  const end = last.selectEnd();
  end.setFormat(last.getFormat());
  end.setStyle(last.getStyle());
  end.insertText(token);
}

export function conversationPlaceholderChips(
  label: (name: ConversationPlaceholder) => string,
): readonly PlaceholderChip[] {
  return CONVERSATION_PLACEHOLDERS.map((name) => ({ token: `{${name}}`, label: label(name) }));
}

export function useConversationPlaceholderChips(): readonly PlaceholderChip[] {
  const t = useTranslations("ConversationPlaceholders");
  return useMemo(() => conversationPlaceholderChips((name) => t(`names.${name}`)), [t]);
}

export function isConversationPlaceholderToken(token: string): boolean {
  return CONVERSATION_PLACEHOLDERS.some((name) => token === `{${name}}`);
}

export function textareaOffsetFromPoint(field: HTMLTextAreaElement, x: number, y: number): number | null {
  if (typeof document.caretPositionFromPoint !== "function") return null;
  const position = document.caretPositionFromPoint(x, y);
  return position?.offsetNode === field ? position.offset : null;
}

export function conversationPlaceholderSpans(text: string): Array<{ start: number; end: number }> {
  return storyTextHighlightRanges(text, STORY_TEXT_CONTEXT.conversation);
}

export function conversationPlaceholderRuns(text: string): Array<{ text: string; placeholder: boolean }> {
  const runs: Array<{ text: string; placeholder: boolean }> = [];
  let offset = 0;
  for (const match of text.matchAll(/\{([^{}]+)\}/g)) {
    if (!isConversationPlaceholder(match[1] ?? "")) continue;
    if (match.index > offset) runs.push({ text: text.slice(offset, match.index), placeholder: false });
    runs.push({ text: match[0], placeholder: true });
    offset = match.index + match[0].length;
  }
  if (offset < text.length) runs.push({ text: text.slice(offset), placeholder: false });
  return runs;
}
