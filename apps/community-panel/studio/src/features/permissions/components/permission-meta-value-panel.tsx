"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  decodePermissionMetaText,
  type PermissionMetaValue,
  type PermissionStyledText,
} from "@apeyron-engineering/shared-types";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/components/ui/utils";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";
import { PermissionPriorityField } from "./permission-number-field";
import {
  PermissionDecorationToolbar,
  PermissionPaintSelect,
  PermissionStyledText as StyledText,
} from "@/components/ui/permission-styled-text-controls";

export interface PermissionMetaValueFormValue {
  text: string;
  priority: string;
  paint: PermissionStyledText["paint"];
  decorations?: NonNullable<PermissionStyledText["decorations"]>;
}

type MetaKind = "prefix" | "suffix";

export function PermissionMetaValueForm({
  kind,
  value,
  onChange,
}: Readonly<{
  kind: MetaKind;
  value: PermissionMetaValueFormValue;
  onChange: (value: PermissionMetaValueFormValue) => void;
}>) {
  const t = useTranslations("PermissionMeta");
  const example = kind === "prefix" ? "[Admin] " : " ★";
  const issueCode = permissionMetaTextIssue(value.text);
  const issueKey = issueCode === "empty" ? "issueEmpty" : "issueTooLong";
  const issue = issueCode ? t(issueKey) : null;
  return (
    <div data-slot="permission-meta-form" className="grid gap-6 py-1">
      <div className="grid gap-3">
        <Label>{t("formatting")}</Label>
        <PermissionDecorationToolbar
          value={value.decorations}
          onChange={(decorations) => onChange({ ...value, decorations })}
        />
        <Label htmlFor={`${kind}-text`}>{t("displayText")}</Label>
        <div className="flex items-center gap-3">
          <Input
            id={`${kind}-text`}
            aria-invalid={Boolean(issue)}
            className="min-w-0 flex-1"
            placeholder={t("example", { example })}
            value={value.text}
            onChange={(event) => onChange({ ...value, text: event.target.value })}
          />
          <PermissionPaintSelect value={value.paint} onChange={(paint) => onChange({ ...value, paint })} />
        </div>
        {issue ? (
          <p role="alert" className="text-destructive-text text-xs">
            {issue}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">{kind === "prefix" ? t("prefixHint") : t("suffixHint")}</p>
        )}
      </div>
      <div className="grid gap-3">
        <PermissionPriorityField
          id={`${kind}-priority`}
          value={value.priority}
          onChange={(priority) => onChange({ ...value, priority })}
        />
        <p className="text-muted-foreground text-xs">{t("priorityHint")}</p>
      </div>
    </div>
  );
}

export function PermissionMetaValuePanel({
  kind,
  values,
  onChange,
}: Readonly<{
  kind: MetaKind;
  values: PermissionMetaValue[];
  onChange: (values: PermissionMetaValue[]) => void;
}>) {
  const t = useTranslations("PermissionMeta");
  const title = kind === "prefix" ? t("prefixes") : t("suffixes");
  const [open, setOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [value, setValue] = useState<PermissionMetaValueFormValue>(emptyValue());

  return (
    <section className="flex h-full min-h-0 flex-col rounded-md bg-background/30 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-medium">{title}</h3>
          <p className="text-muted-foreground mt-1 text-xs">{kind === "prefix" ? t("before") : t("after")}</p>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={create}>
          <Plus /> {t("add")}
        </Button>
      </div>
      <div
        data-slot="permission-meta-values"
        className={cn(
          "mt-4 grid min-h-0 flex-1 gap-2 overflow-y-auto",
          values.length === 0 ? "items-center justify-center" : "content-start",
        )}
      >
        {values.map((item, index) => (
          <article key={index} className="flex items-center gap-3 rounded-[16px] bg-surface-raised px-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                <StyledText
                  value={item.style}
                  fallback={item.value || t(kind === "prefix" ? "emptyPrefix" : "emptySuffix")}
                />
              </p>
              <p className="text-muted-foreground mt-1 text-xs">{t("priority", { value: item.priority })}</p>
            </div>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("edit", { kind, index: index + 1 })}
              onClick={() => edit(index)}
            >
              <Pencil />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("remove", { kind, index: index + 1 })}
              onClick={() => onChange(values.filter((_, current) => current !== index))}
            >
              <Trash2 />
            </Button>
          </article>
        ))}
        {values.length === 0 && <p className="text-muted-foreground text-center text-sm">{t("none", { kind })}</p>}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-6 sm:max-w-xl">
          <DialogHeader className="gap-3">
            <DialogTitle>{t(editingIndex === null ? "addTitle" : "editTitle", { kind })}</DialogTitle>
            <DialogDescription>{t("dialogDescription")}</DialogDescription>
          </DialogHeader>
          <PermissionMetaValueForm kind={kind} value={value} onChange={setValue} />
          <DialogFooter className="pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="button" disabled={Boolean(permissionMetaTextIssue(value.text))} onClick={save}>
              {editingIndex === null ? t("add") : t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );

  function create() {
    setEditingIndex(null);
    setValue(emptyValue());
    setOpen(true);
  }
  function edit(index: number) {
    const item = values[index];
    if (!item) return;
    const style = item.style ?? decodePermissionMetaText(item.value).style;
    setEditingIndex(index);
    setValue({
      text: style?.text ?? item.value,
      priority: String(item.priority),
      paint: style?.paint ?? { kind: "solid", color: MINECRAFT_COLOR_HEX.white },
      decorations: style?.decorations,
    });
    setOpen(true);
  }
  function save() {
    if (permissionMetaTextIssue(value.text)) return;
    const text = value.text.trim();
    const item: PermissionMetaValue = {
      value: text,
      style: { text, paint: value.paint, ...(value.decorations ? { decorations: value.decorations } : {}) },
      priority: Number(value.priority) || 0,
      contexts: [],
      expiresAt: null,
    };
    onChange(
      editingIndex === null
        ? [...values, item]
        : values.map((current, index) => (index === editingIndex ? item : current)),
    );
    setOpen(false);
  }
}

function emptyValue(): PermissionMetaValueFormValue {
  return { text: "", priority: "0", paint: { kind: "solid", color: MINECRAFT_COLOR_HEX.white } };
}

/** Why the text cannot be saved, as a code the form translates; `null` when it can. */
export function permissionMetaTextIssue(text: string): "empty" | "too-long" | null {
  const trimmed = text.trim();
  if (!trimmed) return "empty";
  const count =
    typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)).length
      : Array.from(trimmed).length;
  return count > 64 ? "too-long" : null;
}
