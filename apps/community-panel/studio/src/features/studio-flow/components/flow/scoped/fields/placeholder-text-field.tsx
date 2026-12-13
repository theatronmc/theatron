import { useCallback, useMemo, useRef, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import { flowContextKeys, type FlowVocabulary } from "@apeyron-engineering/shared-types";
import { PlaceholderChips } from "@/features/studio-flow/components/flow/placeholder-chips";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { scopedFlowTextChips } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";

export function PlaceholderTextField({
  kind,
  label,
  vocabulary,
  value,
  onValueChange,
}: {
  kind: "input" | "textarea";
  label: string;
  vocabulary: FlowVocabulary;
  value: string;
  onValueChange: (value: string) => void;
}) {
  const t = useTranslations("FlowScoped");
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chips = useMemo(() => scopedFlowTextChips(vocabulary), [vocabulary]);
  const context = flowContextKeys(vocabulary);
  const insert = useCallback(
    (placeholder: string) => {
      const field = kind === "input" ? inputRef.current : textareaRef.current;
      const start = field?.selectionStart ?? value.length;
      const end = field?.selectionEnd ?? start;
      const next = `${value.slice(0, start)}${placeholder}${value.slice(end)}`;
      const cursor = start + placeholder.length;
      onValueChange(next);
      requestAnimationFrame(() => {
        const nextField =
          kind === "input" ? inputRef.current : textareaRef.current;
        nextField?.focus();
        nextField?.setSelectionRange(cursor, cursor);
      });
    },
    [kind, onValueChange, value],
  );
  const handleDrop = useCallback(
    (event: DragEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const placeholder = event.dataTransfer.getData("text/plain");
      if (!chips.some((chip) => chip.token === placeholder)) return;
      event.preventDefault();
      insert(placeholder);
    },
    [chips, insert],
  );

  return (
    <div className="space-y-3">
      <label className="block space-y-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        {kind === "input" ? (
          <StoryTextField
            ref={inputRef}
            context={context}
            aria-label={label}
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            onDrop={handleDrop}
            onDragOver={(event) => event.preventDefault()}
          />
        ) : (
          <StoryTextField
            multiline
            ref={textareaRef}
            context={context}
            aria-label={label}
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            onDrop={handleDrop}
            onDragOver={(event) => event.preventDefault()}
          />
        )}
      </label>
      <PlaceholderChips title={t("fields.placeholder")} placeholders={chips} onInsert={insert} />
    </div>
  );
}
