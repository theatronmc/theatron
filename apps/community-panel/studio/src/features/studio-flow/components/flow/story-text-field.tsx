"use client";

import { useCallback, useLayoutEffect, useRef, type ComponentProps, type Ref } from "react";
import { storyTextHighlightRanges, storyTextIssues } from "@apeyron-engineering/shared-types";
import { useStoryTextIssueText } from "@/features/studio-flow/components/story/story-text-issue-text";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/components/ui/utils";

export function storyTextHighlightRuns(
  text: string,
  context: readonly string[],
): Array<{ text: string; token: boolean }> {
  const runs: Array<{ text: string; token: boolean }> = [];
  let offset = 0;
  for (const { start, end } of storyTextHighlightRanges(text, context)) {
    if (start > offset) runs.push({ text: text.slice(offset, start), token: false });
    runs.push({ text: text.slice(start, end), token: true });
    offset = end;
  }
  if (offset < text.length) runs.push({ text: text.slice(offset), token: false });
  return runs;
}

const MIRRORED = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "fontStretch",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textIndent",
  "textTransform",
  "textAlign",
  "tabSize",
  "boxSizing",
  "borderRadius",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

interface StoryTextOptions {
  /** The context names this field resolves, e.g. `STORY_TEXT_CONTEXT["quest-display"]`. */
  context: readonly string[];
  validate?: boolean;
  wrapperClassName?: string;
}
type StoryTextFieldProps =
  | ({ multiline?: false; ref?: Ref<HTMLInputElement> } & Omit<ComponentProps<"input">, "ref"> & StoryTextOptions)
  | ({ multiline: true; ref?: Ref<HTMLTextAreaElement> } & Omit<ComponentProps<"textarea">, "ref"> & StoryTextOptions);

function fieldText(value: unknown): string {
  if (typeof value === "string") return value;
  return value === undefined ? "" : String(value);
}

/** Highlight tokens in a mirrored layer because the Custom Highlight API cannot paint inside form controls. */
export function StoryTextField({
  context,
  validate = true,
  wrapperClassName,
  multiline,
  ref,
  ...control
}: StoryTextFieldProps) {
  const issueText = useStoryTextIssueText();
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const text = fieldText(control.value);
  const setField = useCallback(
    (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      fieldRef.current = node;
      if (typeof ref === "function") ref(node as never);
      else if (ref) (ref as { current: unknown }).current = node;
    },
    [ref],
  );

  useLayoutEffect(() => {
    const field = fieldRef.current,
      layer = layerRef.current;
    if (!field || !layer || typeof getComputedStyle !== "function") return;
    const scroll = () => {
      layer.scrollTop = field.scrollTop;
      layer.scrollLeft = field.scrollLeft;
    };
    const measure = () => {
      const style = getComputedStyle(field);
      for (const property of MIRRORED) layer.style[property] = style[property];
      const px = (value: string) => Number.parseFloat(value) || 0;
      const borders = px(style.borderLeftWidth) + px(style.borderRightWidth);
      const scrollbar = Math.max(0, field.offsetWidth - field.clientWidth - borders);
      Object.assign(layer.style, {
        top: `${field.offsetTop}px`,
        left: `${field.offsetLeft}px`,
        width: `${field.offsetWidth - scrollbar}px`,
        height: `${field.offsetHeight}px`,
      });
      if (!multiline)
        layer.style.lineHeight = `${field.clientHeight - px(style.paddingTop) - px(style.paddingBottom)}px`;
      scroll();
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(field);
    field.addEventListener("scroll", scroll);
    field.addEventListener("input", scroll);
    field.addEventListener("keyup", scroll);
    return () => {
      observer?.disconnect();
      field.removeEventListener("scroll", scroll);
      field.removeEventListener("input", scroll);
      field.removeEventListener("keyup", scroll);
    };
  }, [multiline]);
  useLayoutEffect(() => {
    const field = fieldRef.current,
      layer = layerRef.current;
    if (field && layer) {
      layer.scrollTop = field.scrollTop;
      layer.scrollLeft = field.scrollLeft;
    }
  }, [text]);

  const issues = validate && text ? storyTextIssues(text, context) : [];
  return (
    <div className={cn("min-w-0", wrapperClassName)}>
      <div className="relative">
        {multiline ? (
          <Textarea {...(control as ComponentProps<"textarea">)} ref={setField} />
        ) : (
          <Input {...(control as ComponentProps<typeof Input>)} ref={setField} />
        )}
        <div
          ref={layerRef}
          aria-hidden
          data-story-text-layer
          className={cn(
            "pointer-events-none absolute top-0 left-0 overflow-hidden border-solid border-transparent text-transparent select-none",
            multiline ? "break-words whitespace-pre-wrap" : "whitespace-pre",
          )}
        >
          {storyTextHighlightRuns(text, context).map((run, index) =>
            run.token ? (
              <mark key={index} data-story-token className="bg-primary/15 rounded-[3px] text-transparent">
                {run.text}
              </mark>
            ) : (
              <span key={index}>{run.text}</span>
            ),
          )}
          {/* Keeps a trailing newline's empty last line in the layer's height. */}
          {multiline ? "​" : null}
        </div>
      </div>
      {issues.length ? (
        <ul role="alert" className="text-destructive-text mt-1 space-y-0.5 text-xs">
          {issues.map((issue, index) => (
            <li key={index}>{issueText(issue)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
