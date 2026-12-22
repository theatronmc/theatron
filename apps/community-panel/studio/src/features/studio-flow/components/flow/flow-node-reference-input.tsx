"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import {
  flowPageNodeSpec,
  type FlowBookNodeIndexEntry,
  type FlowNodeReferenceInput,
} from "@apeyron-engineering/shared-types";
import { AuthoringPickerDialog } from "@/features/authoring-kernel/public";
import { Button } from "@/components/ui/button";
import { useFlowNodeText } from "./flow-node-text";

type ReferenceT = ReturnType<typeof useTranslations<"FlowInspectorReference">>;

function referenceError(
  t: ReferenceT,
  input: FlowNodeReferenceInput,
  nodeId: string,
  value: unknown,
  id: string | null,
  matches: FlowBookNodeIndexEntry[],
  target: FlowBookNodeIndexEntry | undefined,
): string | null {
  if (value !== null && value !== undefined && id === null) return t("invalidFormat");
  if (matches.length > 1) return t("ambiguous");
  if (id === null) return null;
  if (!target) return t("missingNode");
  if (!input.acceptsNodeTypes.includes(target.nodeType) || (!input.allowSelf && id === nodeId)) {
    return t("incompatibleType");
  }
  return null;
}

function ReferenceStatus({
  t,
  id,
  target,
  error,
  issue,
  preview,
  kindOf,
  onOpen,
  onChange,
  inputLabel,
}: {
  t: ReferenceT;
  id: string | null;
  target: FlowBookNodeIndexEntry | undefined;
  error: string | null;
  issue?: string;
  preview?: string;
  kindOf: (nodeType: string) => string;
  onOpen?(pageId: string, nodeId: string): void;
  onChange(value: string | null): void;
  inputLabel: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-[28px] bg-primary/10 p-4 text-xs">
      <div className="min-w-0 flex-1 space-y-1">
        {id !== null ? (
          <p className="truncate font-medium">{target ? `${kindOf(target.nodeType)} · ${target.nodeLabel}` : id}</p>
        ) : null}
        {preview ? <p className="text-muted-foreground">{preview}</p> : null}
        {onOpen && target ? (
          <p className="text-muted-foreground">
            {target.chapterLabel ?? t("noChapter")} / {target.pageLabel}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="bg-destructive/10 text-destructive-text rounded-xs px-2 py-1">
            {id ? t("blockedWithId", { error, id }) : t("blocked", { error })}
          </p>
        ) : issue && id ? (
          <p role="alert" className="bg-destructive/10 text-destructive-text rounded-xs px-2 py-1">
            {t("issueBlocked", { issue })}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onOpen && target && id ? (
          <Button variant="outline" size="sm" onClick={() => onOpen(target.pageId, id)}>
            {t("openNode")}
          </Button>
        ) : null}
        <Button
          variant="destructive"
          size="icon-sm"
          aria-label={t("remove", { label: inputLabel })}
          onClick={() => onChange(null)}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

export function FlowNodeReferenceInputControl({
  input,
  nodeId,
  value,
  nodeIndex,
  onChange,
  onOpen,
  description,
  candidates,
  suggestion,
  issue,
  preview,
}: {
  input: FlowNodeReferenceInput;
  nodeId: string;
  value: unknown;
  nodeIndex: FlowBookNodeIndexEntry[];
  description?: string;
  /** Restricts the picker to these node ids; the stored value is still validated against the whole book. */
  candidates?: readonly string[];
  suggestion?: { id: string; label: string };
  /** A node-specific reason the chosen target cannot be used, shown when the reference itself resolves. */
  issue?: string;
  preview?: string;
  onChange(value: string | null): void;
  /** Cross-Page navigation to the target node; omitted where the panel offers no jump (e.g. Quest/Progress on an Objective). */
  onOpen?(pageId: string, nodeId: string): void;
}) {
  const t = useTranslations("FlowInspectorReference");
  const { kindLabel, fieldLabel } = useFlowNodeText();
  const [open, setOpen] = useState(false);
  const inputLabel = fieldLabel(input.label);
  const kindOf = (nodeType: string) => kindLabel(nodeType, flowPageNodeSpec(nodeType)?.label ?? nodeType);
  const id = typeof value === "string" && value ? value : null;
  const matches = id === null ? [] : nodeIndex.filter((entry) => entry.nodeId === id);
  const target = matches.length === 1 ? matches[0] : undefined;
  const error = referenceError(t, input, nodeId, value, id, matches, target);
  const pickerItems = nodeIndex
    .filter(
      (entry) => input.acceptsNodeTypes.includes(entry.nodeType) && (!candidates || candidates.includes(entry.nodeId)),
    )
    .map((entry) => ({
      id: entry.nodeId,
      label: entry.nodeLabel,
      hint: entry.nodeId,
      group: `${entry.chapterLabel ?? t("noChapter")} / ${entry.pageLabel}`,
      badge: kindOf(entry.nodeType),
      value: entry.nodeId,
      selected: id === entry.nodeId,
      disabled:
        (!input.allowSelf && entry.nodeId === nodeId) ||
        nodeIndex.filter((candidate) => candidate.nodeId === entry.nodeId).length !== 1,
      disabledReason: t("disabledReason"),
    }));

  return (
    <section className="space-y-3 border-t border-border/50 pt-4" aria-label={inputLabel}>
      <p className="text-xs font-semibold">{inputLabel}</p>
      {description ? <p className="text-muted-foreground text-xs">{description}</p> : null}
      {id === null && !error ? (
        <p className="text-muted-foreground text-xs">{input.required ? t("missingRequired") : t("noReference")}</p>
      ) : null}
      {id !== null || error ? (
        <ReferenceStatus
          t={t}
          id={id}
          target={target}
          error={error}
          issue={issue}
          preview={preview}
          kindOf={kindOf}
          onOpen={onOpen}
          onChange={onChange}
          inputLabel={inputLabel}
        />
      ) : null}
      {id === null && suggestion ? (
        <Button variant="secondary" size="sm" onClick={() => onChange(suggestion.id)}>
          {t("useSuggestion", { label: suggestion.label })}
        </Button>
      ) : null}
      <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}>
        {t("choose", { label: inputLabel })}
      </Button>
      <AuthoringPickerDialog
        open={open}
        title={t("choose", { label: inputLabel })}
        searchPlaceholder={t("searchPlaceholder")}
        items={pickerItems}
        onPick={(selectedId) => {
          onChange(selectedId);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </section>
  );
}
