"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { $insertDataTransferForPlainText, $insertDataTransferForRichText, caretFromPoint } from "@lexical/clipboard";
import { $patchStyleText } from "@lexical/selection";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  ListItemNode,
  ListNode,
  REMOVE_LIST_COMMAND,
} from "@lexical/list";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  DROP_COMMAND,
  FORMAT_TEXT_COMMAND,
  KEY_DOWN_COMMAND,
  PASTE_COMMAND,
  type EditorState,
  type LexicalNode,
  type RangeSelection,
  type TextFormatType,
} from "lexical";
import {
  CONVERSATION_MAX_LINE_BREAKS,
  CONVERSATION_MAX_LIST_ITEMS,
  CONVERSATION_MAX_MESSAGE_TEXT_LENGTH,
  CONVERSATION_MAX_TEXT_SEGMENTS,
  conversationGraphemeCount,
  conversationTextPlainText,
  normalizeConversationText,
  type ConversationText,
  type ConversationTextDecorations,
  type ConversationTextInlineSegment,
  type ConversationTextListItem,
  type ConversationTextPaint,
  type ConversationTextSegment,
} from "@apeyron-engineering/shared-types";
import {
  Bold,
  Check,
  Italic,
  List,
  ListOrdered,
  Palette,
  Rainbow,
  RemoveFormatting,
  Strikethrough,
  Underline,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";
import { lexicalPaintStyle, paintFromLexicalStyle } from "./conversation-text-presentation";
import { conversationTextToolbarState, type ConversationTextToolbarState } from "./conversation-text-toolbar-state";
import { PlaceholderChips } from "@/features/studio-flow/components/flow/placeholder-chips";
import {
  $insertConversationPlaceholder,
  conversationPlaceholderSpans,
  useConversationPlaceholderChips,
  isConversationPlaceholderToken,
} from "./conversation-placeholders";

const EDITOR_NAMESPACE = "TheatronConversationText";
const LEXICAL_MIME = "application/x-lexical-editor";
const SEMANTIC_COLORS = (
  [
    "white",
    "gray",
    "dark_gray",
    "black",
    "red",
    "dark_red",
    "gold",
    "yellow",
    "green",
    "dark_green",
    "aqua",
    "dark_aqua",
    "blue",
    "dark_blue",
    "light_purple",
    "dark_purple",
  ] as const
).map((color) => MINECRAFT_COLOR_HEX[color]);
const EMPTY_TOOLBAR_STATE: ConversationTextToolbarState = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  paint: undefined,
};

export function ConversationTextEditor({
  value,
  onChange,
}: Readonly<{
  value: ConversationText;
  onChange: (value: ConversationText) => void;
}>) {
  const t = useTranslations("ConversationTextEditor");
  const initialValue = useRef(value).current;
  const initialConfig = useMemo(
    () => ({
      namespace: EDITOR_NAMESPACE,
      onError(error: Error) {
        throw error;
      },
      editorState: () => seedEditor(initialValue),
      nodes: [ListNode, ListItemNode],
      theme: {
        list: {
          ol: "list-decimal space-y-1 pl-6",
          ul: "list-disc space-y-1 pl-6",
          listitem: "pl-1",
        },
        text: {
          bold: "font-bold",
          italic: "italic",
          underline: "underline decoration-[1.5px] underline-offset-[3px]",
          strikethrough: "line-through",
          underlineStrikethrough: "underline decoration-[1.5px] underline-offset-[3px] line-through",
        },
      },
    }),
    [initialValue],
  );
  const visibleCount = conversationGraphemeCount(conversationTextPlainText(value).replaceAll("\n", ""));
  const segmentCount = value.segments.reduce(
    (count, segment) =>
      count +
      (segment.kind === "list"
        ? 1 + segment.items.reduce((itemCount, item) => itemCount + item.segments.length, 0)
        : 1),
    0,
  );
  const listItemCount = value.segments.reduce(
    (count, segment) => count + (segment.kind === "list" ? segment.items.length : 0),
    0,
  );
  const breakCount = value.segments.reduce((count, segment, index) => {
    if (segment.kind === "lineBreak") return count + 1;
    if (segment.kind !== "list") return count;
    const previous = value.segments[index - 1];
    const next = value.segments[index + 1];
    const blockBoundaries =
      (previous && previous.kind !== "lineBreak" ? 1 : 0) + (next && next.kind !== "lineBreak" ? 1 : 0);
    return (
      count +
      blockBoundaries +
      Math.max(0, segment.items.length - 1) +
      segment.items.reduce(
        (itemCount, item) => itemCount + item.segments.filter((inline) => inline.kind === "lineBreak").length,
        0,
      )
    );
  }, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <LexicalComposer initialConfig={initialConfig}>
        <ConversationTextToolbar />
        <div className="relative min-h-0 flex-1 overflow-y-auto rounded-[28px] bg-background/40">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={t("messageText")}
                className="min-h-full whitespace-pre-wrap px-5 py-5 text-base leading-7 outline-none sm:px-6"
              />
            }
            placeholder={
              <p className="pointer-events-none absolute top-5 left-5 text-muted-foreground sm:left-6">
                {t("placeholder")}
              </p>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <HistoryPlugin />
          <ListPlugin />
          <OnChangePlugin onChange={(editorState) => emitConversationText(editorState, onChange)} />
          <ConversationClipboardPlugin />
          <ConversationPlaceholderDropPlugin />
          <ConversationPlaceholderHighlightPlugin />
          <ConversationKeyboardShortcutsPlugin />
        </div>
      </LexicalComposer>
      <div className="flex flex-wrap gap-2 px-1 text-xs text-muted-foreground">
        <CounterPill invalid={visibleCount > CONVERSATION_MAX_MESSAGE_TEXT_LENGTH}>
          {t("characters", { count: String(visibleCount), max: String(CONVERSATION_MAX_MESSAGE_TEXT_LENGTH) })}
        </CounterPill>
        <CounterPill invalid={segmentCount > CONVERSATION_MAX_TEXT_SEGMENTS}>
          {t("segments", { count: String(segmentCount), max: String(CONVERSATION_MAX_TEXT_SEGMENTS) })}
        </CounterPill>
        <CounterPill invalid={breakCount > CONVERSATION_MAX_LINE_BREAKS}>
          {t("lineBreaks", { count: String(breakCount), max: String(CONVERSATION_MAX_LINE_BREAKS) })}
        </CounterPill>
        {listItemCount > 0 ? (
          <CounterPill invalid={listItemCount > CONVERSATION_MAX_LIST_ITEMS}>
            {t("listItems", { count: String(listItemCount), max: String(CONVERSATION_MAX_LIST_ITEMS) })}
          </CounterPill>
        ) : null}
      </div>
    </div>
  );
}

type ListKind = "ordered" | "unordered";

function listKindOf(node: LexicalNode | null): ListKind | undefined {
  if (!$isListNode(node)) return undefined;
  return node.getListType() === "number" ? "ordered" : "unordered";
}

function listCommandFor(listType: ListKind, activeList: ListKind | undefined) {
  if (activeList === listType) return REMOVE_LIST_COMMAND;
  return listType === "ordered" ? INSERT_ORDERED_LIST_COMMAND : INSERT_UNORDERED_LIST_COMMAND;
}

function ConversationTextToolbar() {
  const t = useTranslations("ConversationTextEditor");
  const placeholderChips = useConversationPlaceholderChips();
  const [editor] = useLexicalComposerContext();
  const [toolbarState, setToolbarState] = useState<ConversationTextToolbarState>(EMPTY_TOOLBAR_STATE);
  const [activeList, setActiveList] = useState<ListKind | undefined>();
  // Chips stay draggable, so pressing one may blur the editor; clicks reuse the last caret.
  const lastSelection = useRef<RangeSelection | null>(null);

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) => {
        editorState.read(() => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) lastSelection.current = selection.clone();
          if (!$isRangeSelection(selection)) {
            setToolbarState(EMPTY_TOOLBAR_STATE);
            setActiveList(undefined);
            return;
          }
          const textNode = selection.getNodes().find($isTextNode);
          let ancestor: LexicalNode | null = selection.anchor.getNode();
          while (ancestor && !$isListNode(ancestor)) ancestor = ancestor.getParent();
          setActiveList(listKindOf(ancestor));
          setToolbarState(
            conversationTextToolbarState({
              formats: (["bold", "italic", "underline", "strikethrough"] as TextFormatType[]).filter((formatType) =>
                selection.hasFormat(formatType),
              ),
              lexicalStyle: textNode?.getStyle() ?? "",
            }),
          );
        });
      }),
    [editor],
  );

  const format = (formatType: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, formatType);
  const toggleList = (listType: "ordered" | "unordered") =>
    editor.dispatchCommand(listCommandFor(listType, activeList), undefined);
  const applyPaint = (paint?: ConversationTextPaint) => {
    editor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const properties = stylePatch(lexicalPaintStyle(paint));
      $patchStyleText(selection, {
        "--theatron-paint": null,
        "--theatron-colors": null,
        color: null,
        "background-image": null,
        "background-clip": null,
        "-webkit-background-clip": null,
        ...properties,
      });
    });
  };
  const insertPlaceholder = (token: string) => {
    editor.update(() => {
      const saved = lastSelection.current;
      if (
        !$isRangeSelection($getSelection()) &&
        saved &&
        $getNodeByKey(saved.anchor.key) &&
        $getNodeByKey(saved.focus.key)
      ) {
        $setSelection(saved.clone());
      }
      $insertConversationPlaceholder(token);
    });
    editor.focus();
  };
  return (
    <div className="glass space-y-5 rounded-[28px] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{t("format")}</span>
        <div>
          <div className="flex items-center gap-1 rounded-full bg-background/45 p-1">
            <FormatButton label={t("bold")} active={toolbarState.bold} onClick={() => format("bold")}>
              <Bold />
            </FormatButton>
            <FormatButton label={t("italic")} active={toolbarState.italic} onClick={() => format("italic")}>
              <Italic />
            </FormatButton>
            <FormatButton label={t("underline")} active={toolbarState.underline} onClick={() => format("underline")}>
              <Underline />
            </FormatButton>
            <FormatButton
              label={t("strikethrough")}
              active={toolbarState.strikethrough}
              onClick={() => format("strikethrough")}
            >
              <Strikethrough />
            </FormatButton>
            <FormatButton
              label={t("bulletedList")}
              active={activeList === "unordered"}
              onClick={() => toggleList("unordered")}
            >
              <List />
            </FormatButton>
            <FormatButton
              label={t("numberedList")}
              active={activeList === "ordered"}
              onClick={() => toggleList("ordered")}
            >
              <ListOrdered />
            </FormatButton>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-sm font-medium">
            <Palette className="size-4 text-muted-foreground" aria-hidden /> {t("textColor")}
          </span>
          <Button
            type="button"
            size="sm"
            variant={!toolbarState.paint ? "secondary" : "ghost"}
            aria-pressed={!toolbarState.paint}
            onMouseDown={keepEditorSelection}
            onClick={() => applyPaint()}
          >
            <RemoveFormatting className="size-4" /> {t("automatic")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {SEMANTIC_COLORS.map((color) => {
            const active = toolbarState.paint?.kind === "solid" && toolbarState.paint.color === color;
            return (
              <button
                key={color}
                type="button"
                aria-label={t("color", { color })}
                aria-pressed={active}
                className={cn(
                  "relative grid size-8 place-items-center rounded-full transition-transform hover:scale-105",
                  active && "ring-2 ring-primary ring-offset-2 ring-offset-transparent",
                )}
                style={{ backgroundColor: color }}
                onMouseDown={keepEditorSelection}
                onClick={() => applyPaint({ kind: "solid", color })}
              >
                {active ? <Check className="size-4 text-white mix-blend-difference" strokeWidth={3} /> : null}
              </button>
            );
          })}
          <label
            className="group relative grid size-9 cursor-pointer place-items-center rounded-full bg-surface-raised text-xs font-semibold transition-colors hover:bg-overlay"
            title={t("customColor")}
          >
            RGB
            <input
              aria-label={t("customRgb")}
              type="color"
              className="absolute inset-0 cursor-pointer opacity-0"
              defaultValue={MINECRAFT_COLOR_HEX.white}
              onChange={(event) => applyPaint({ kind: "solid", color: event.target.value.toUpperCase() })}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant={toolbarState.paint?.kind === "rainbow" ? "secondary" : "ghost"}
            aria-pressed={toolbarState.paint?.kind === "rainbow"}
            onMouseDown={keepEditorSelection}
            onClick={() => applyPaint({ kind: "rainbow" })}
          >
            <Rainbow className="size-4" /> {t("rainbow")}
          </Button>
        </div>
      </div>

      <PlaceholderChips title={t("placeholders")} placeholders={placeholderChips} onInsert={insertPlaceholder} />
    </div>
  );
}

const PLACEHOLDER_HIGHLIGHT = "conversation-placeholder";
const placeholderRanges = new Map<object, Range[]>();

function publishPlaceholderHighlight(): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  const ranges = [...placeholderRanges.values()].flat();
  if (ranges.length > 0) CSS.highlights.set(PLACEHOLDER_HIGHLIGHT, new Highlight(...ranges));
  else CSS.highlights.delete(PLACEHOLDER_HIGHLIGHT);
}

/** Highlight tokens in place. Tokens split across DOM text nodes remain unhighlighted. */
function ConversationPlaceholderHighlightPlugin() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const refresh = () => {
      const root = editor.getRootElement();
      const ranges: Range[] = [];
      if (root) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const span of conversationPlaceholderSpans(node.textContent ?? "")) {
            const range = document.createRange();
            range.setStart(node, span.start);
            range.setEnd(node, span.end);
            ranges.push(range);
          }
        }
      }
      placeholderRanges.set(editor, ranges);
      publishPlaceholderHighlight();
    };
    const unregisterUpdate = editor.registerUpdateListener(refresh);
    const unregisterRoot = editor.registerRootListener(refresh);
    return () => {
      unregisterUpdate();
      unregisterRoot();
      placeholderRanges.delete(editor);
      publishPlaceholderHighlight();
    };
  }, [editor]);
  return null;
}

function ConversationPlaceholderDropPlugin() {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          const token = event.dataTransfer?.getData("text/plain") ?? "";
          if (!isConversationPlaceholderToken(token)) return false;
          event.preventDefault();
          const caret = caretFromPoint(event.clientX, event.clientY, editor.getRootElement());
          editor.update(() =>
            $insertConversationPlaceholder(
              token,
              caret ? { node: $getNearestNodeFromDOMNode(caret.node), offset: caret.offset } : undefined,
            ),
          );
          editor.focus();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );
  return null;
}

function FormatButton({
  label,
  active,
  onClick,
  children,
}: Readonly<{
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}>) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant={active ? "default" : "ghost"}
      className="rounded-full [&_svg]:size-4"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onMouseDown={keepEditorSelection}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function CounterPill({ invalid, children }: Readonly<{ invalid: boolean; children: ReactNode }>) {
  return (
    <span
      className={cn("rounded-full bg-background/35 px-3 py-1", invalid && "bg-destructive/10 text-destructive-text")}
    >
      {children}
    </span>
  );
}

function keepEditorSelection(event: ReactMouseEvent): void {
  event.preventDefault();
}

function ConversationClipboardPlugin() {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          if (!(event instanceof ClipboardEvent) || !event.clipboardData) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return false;
          const lexical = event.clipboardData.getData(LEXICAL_MIME);
          let internal = false;
          if (lexical) {
            try {
              internal = (JSON.parse(lexical) as { namespace?: unknown }).namespace === EDITOR_NAMESPACE;
            } catch {
              internal = false;
            }
          }
          if (internal) $insertDataTransferForRichText(event.clipboardData, selection, editor);
          else $insertDataTransferForPlainText(event.clipboardData, selection);
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );
  return null;
}

function shortcutFormat(key: string, shift: boolean): TextFormatType | null {
  if (key === "b") return "bold";
  if (key === "i") return "italic";
  if (key === "u") return "underline";
  return shift && key === "x" ? "strikethrough" : null;
}

function ConversationKeyboardShortcutsPlugin() {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
          const format = shortcutFormat(event.key.toLowerCase(), event.shiftKey);
          if (!format) return false;
          event.preventDefault();
          return editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );
  return null;
}

function seedEditor(value: ConversationText): void {
  const root = $getRoot();
  let paragraph = $createParagraphNode();
  for (const segment of value.segments) {
    if (segment.kind === "list") {
      if (paragraph.getChildrenSize() > 0) root.append(paragraph);
      const list = $createListNode(segment.listType === "ordered" ? "number" : "bullet");
      for (const item of segment.items) {
        const listItem = $createListItemNode();
        appendInlineNodes(listItem, item.segments);
        list.append(listItem);
      }
      root.append(list);
      paragraph = $createParagraphNode();
      continue;
    }
    if (segment.kind === "lineBreak") {
      paragraph.append($createLineBreakNode());
      continue;
    }
    appendInlineNodes(paragraph, [segment]);
  }
  if (paragraph.getChildrenSize() > 0 || root.getChildrenSize() === 0) root.append(paragraph);
}

function appendInlineNodes(
  parent: ReturnType<typeof $createParagraphNode> | ReturnType<typeof $createListItemNode>,
  segments: ConversationTextInlineSegment[],
): void {
  for (const segment of segments) {
    if (segment.kind === "lineBreak") {
      parent.append($createLineBreakNode());
      continue;
    }
    const node = $createTextNode(segment.text);
    for (const decoration of ["bold", "italic", "underline", "strikethrough"] as const) {
      if (segment.decorations?.[decoration] === true) node.toggleFormat(decoration);
    }
    node.setStyle(lexicalPaintStyle(segment.paint));
    parent.append(node);
  }
}

function emitConversationText(editorState: EditorState, onChange: (value: ConversationText) => void): void {
  editorState.read(() => onChange(readConversationText()));
}

function readConversationText(): ConversationText {
  const segments: ConversationTextSegment[] = [];
  const children = $getRoot().getChildren();
  children.forEach((child, index) => {
    if ($isListNode(child)) {
      const items: ConversationTextListItem[] = child
        .getChildren()
        .filter($isListItemNode)
        .map((item) => {
          const inline: ConversationTextInlineSegment[] = [];
          for (const itemChild of item.getChildren()) readInlineNode(itemChild, inline);
          return { segments: inline };
        });
      segments.push({
        kind: "list",
        listType: child.getListType() === "number" ? "ordered" : "unordered",
        items,
      });
    } else {
      readInlineNode(child, segments);
    }
    const next = children[index + 1];
    if (next && !$isListNode(child) && !$isListNode(next)) segments.push({ kind: "lineBreak" });
  });
  return normalizeConversationText({ segments });
}

function readInlineNode(
  node: LexicalNode,
  segments: ConversationTextSegment[] | ConversationTextInlineSegment[],
): void {
  if ($isLineBreakNode(node)) {
    segments.push({ kind: "lineBreak" });
    return;
  }
  if ($isTextNode(node)) {
    const decorations: ConversationTextDecorations = {};
    for (const decoration of ["bold", "italic", "underline", "strikethrough"] as const) {
      if (node.hasFormat(decoration)) decorations[decoration] = true;
    }
    segments.push({
      kind: "text",
      text: node.getTextContent(),
      ...(Object.keys(decorations).length > 0 ? { decorations } : {}),
      ...(paintFromLexicalStyle(node.getStyle()) ? { paint: paintFromLexicalStyle(node.getStyle()) } : {}),
    });
    return;
  }
  if ($isElementNode(node)) for (const child of node.getChildren()) readInlineNode(child, segments);
}

function stylePatch(style: string, clear: string[] = []): Record<string, string | null> {
  const patch: Record<string, string | null> = Object.fromEntries(clear.map((property) => [property, null]));
  for (const declaration of style.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator <= 0) continue;
    patch[declaration.slice(0, separator).trim()] = declaration.slice(separator + 1).trim();
  }
  return patch;
}
