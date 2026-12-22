"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, FileImage, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/components/ui/utils";
import { useAuthoringAssetContent } from "@/api/authoring-assets";
import { useObjectUrl } from "./item-asset-preview";

export type EditableTextureAssignment = { reference: string; hash?: string; file?: File };

/** The workspace's default: a picked file, else the tenant's stored asset content. */
function useStoredTexturePreviewUrl(assignment: EditableTextureAssignment): string | undefined {
  const storedAsset = useAuthoringAssetContent(assignment.file ? undefined : assignment.hash);
  return useObjectUrl(assignment.file ?? storedAsset.data) ?? undefined;
}

export function TextureAssignmentWorkspace({
  assignments,
  disabled,
  onSelect,
  usePreviewUrl = useStoredTexturePreviewUrl,
}: Readonly<{
  assignments: EditableTextureAssignment[];
  disabled: boolean;
  onSelect: (index: number, file: File) => void;
  /** Platform items supply public texture URLs. Workspace items resolve tenant assets. */
  usePreviewUrl?: (assignment: EditableTextureAssignment) => string | undefined;
}>) {
  const t = useTranslations("ItemTextures");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = Math.min(selectedIndex, assignments.length - 1);
  const selected = assignments[safeIndex];

  return (
    <section
      className="grid min-h-72 overflow-hidden rounded-lg bg-surface-raised sm:col-span-2 lg:col-span-3 lg:grid-cols-[minmax(240px,0.75fr)_minmax(0,1.5fr)]"
      data-testid="item-texture-assignments"
    >
      <div className="p-3">
        <div className="flex items-center justify-between gap-3 px-2 pb-3">
          <div>
            <p className="text-sm font-semibold">{t("assignments")}</p>
            <p className="text-xs text-muted-foreground">{t("slots", { count: assignments.length })}</p>
          </div>
          <span className="grid size-8 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
            {assignments.length}
          </span>
        </div>
        <div className="grid gap-2">
          {assignments.map((assignment, index) => {
            const selectedRow = index === safeIndex;
            const ready = !!assignment.hash || !!assignment.file;
            return (
              <button
                key={assignment.reference}
                type="button"
                disabled={disabled}
                aria-pressed={selectedRow}
                onClick={() => setSelectedIndex(index)}
                className={cn(
                  "flex min-w-0 items-center gap-3 rounded-[18px] px-3 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  selectedRow ? "bg-primary/10" : "bg-surface hover:bg-overlay",
                )}
              >
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-[12px]",
                    selectedRow ? "bg-primary/15 text-primary" : "bg-surface-raised text-muted-foreground",
                  )}
                >
                  <FileImage className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={assignment.reference}>
                    {textureReferenceName(assignment.reference)}
                  </span>
                  <span className={cn("block truncate text-xs", ready ? "text-status-success" : "text-status-warning")}>
                    {assignment.file?.name ?? (ready ? t("ready") : t("missing"))}
                  </span>
                </span>
                {ready && <CheckCircle2 className="size-4 shrink-0 text-status-success" aria-hidden />}
              </button>
            );
          })}
        </div>
      </div>

      {selected && (
        <SelectedTexturePane
          selected={selected}
          index={safeIndex}
          disabled={disabled}
          onSelect={onSelect}
          usePreviewUrl={usePreviewUrl}
        />
      )}
    </section>
  );
}

function textureStateKey(assignment: EditableTextureAssignment): "modified" | "saved" | "required" {
  if (assignment.file) return "modified";
  return assignment.hash ? "saved" : "required";
}

function SelectedTexturePane({
  selected,
  index,
  disabled,
  onSelect,
  usePreviewUrl,
}: Readonly<{
  selected: EditableTextureAssignment;
  index: number;
  disabled: boolean;
  onSelect: (index: number, file: File) => void;
  usePreviewUrl: (assignment: EditableTextureAssignment) => string | undefined;
}>) {
  const t = useTranslations("ItemTextures");
  const previewUrl = usePreviewUrl(selected);
  const selectedState = t(textureStateKey(selected));
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold" title={selected.reference}>
            {textureReferenceName(selected.reference)}
          </p>
          <code className="block truncate text-xs text-muted-foreground" title={selected.reference}>
            {selected.reference}
          </code>
        </div>
        <span
          className={cn(
            "rounded-full px-3 py-1 text-xs font-medium",
            selected.hash || selected.file
              ? "bg-status-success/10 text-status-success"
              : "bg-status-warning/10 text-status-warning",
          )}
        >
          {selectedState}
        </span>
      </div>

      <div className="grid flex-1 items-stretch gap-4 sm:grid-cols-[140px_minmax(0,1fr)]">
        <div className="grid min-h-36 place-items-center overflow-hidden rounded-md bg-surface p-4">
          {previewUrl ? (
            <RawImage
              src={previewUrl}
              alt={t("preview", { name: textureReferenceName(selected.reference) })}
              className="size-full object-contain"
              style={{ imageRendering: "pixelated" }}
            />
          ) : (
            <FileImage className="size-10 text-muted-foreground/50" aria-hidden />
          )}
        </div>
        <label
          className={cn(
            "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-md bg-surface p-5 text-center transition-colors hover:bg-overlay",
            disabled && "pointer-events-none opacity-60",
          )}
        >
          <span className="grid size-10 place-items-center rounded-full bg-primary/10 text-primary">
            <Upload className="size-5" />
          </span>
          <span className="text-sm font-medium">{t("replace")}</span>
          <span className="text-xs text-muted-foreground">{t("pngLimit")}</span>
          <Input
            type="file"
            accept="image/png,.png"
            disabled={disabled}
            className="sr-only"
            aria-label={t("replaceAria", { reference: selected.reference })}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onSelect(index, file);
              event.target.value = "";
            }}
          />
        </label>
      </div>
    </div>
  );
}

function textureReferenceName(reference: string) {
  return reference.split("/").at(-1) ?? reference;
}

export function MissingTextureDropzone({
  assignments,
  onSelect,
}: Readonly<{
  assignments: Array<{ assignment: EditableTextureAssignment; index: number }>;
  onSelect: (index: number, file: File) => void;
}>) {
  const t = useTranslations("ItemTextures");
  return (
    <div className="flex h-full min-w-0 flex-col gap-2">
      <Label>{t("missingTextures")}</Label>
      <div className="grid min-h-32 flex-1 gap-2 rounded-md border border-dashed border-status-warning/60 bg-status-warning/5 p-3">
        {assignments.map(({ assignment, index }) => (
          <label
            key={assignment.reference}
            className="flex cursor-pointer items-center justify-between gap-3 rounded-[16px] bg-surface-raised px-4 py-3"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium" title={assignment.reference}>
                {assignment.reference}
              </span>
              <span className="text-xs text-status-warning">{t("pngRequired")}</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-2 text-sm text-primary">
              <Upload className="size-4" />
              {t("upload")}
            </span>
            <Input
              type="file"
              accept="image/png,.png"
              className="sr-only"
              aria-label={t("uploadAria", { reference: assignment.reference })}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onSelect(index, file);
                event.target.value = "";
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

export function AssetDropzone({
  id,
  title,
  accept,
  fileName,
  detail,
  note,
  multiple,
  dragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onSelect,
  onSelectMany,
  onRemove,
}: Readonly<{
  id: string;
  title: string;
  accept: string;
  fileName: string | null;
  detail: string;
  note?: string;
  multiple?: boolean;
  dragging: boolean;
  onDragOver: React.DragEventHandler<HTMLDivElement>;
  onDragLeave: React.DragEventHandler<HTMLDivElement>;
  onDrop: React.DragEventHandler<HTMLDivElement>;
  onSelect: (file: File) => void;
  onSelectMany?: (files: File[]) => void;
  onRemove?: () => void;
}>) {
  const t = useTranslations("ItemTextures");
  return (
    <div className="flex h-full min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{title}</Label>
      <div
        data-testid={`${id}-dropzone`}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          "flex min-h-32 flex-1 flex-col gap-3 rounded-md border border-dashed bg-surface-raised p-4 transition-colors focus-within:ring-2 focus-within:ring-primary",
          dragging ? "border-primary bg-primary/10" : "border-border hover:border-primary/60",
        )}
      >
        <label htmlFor={id} className="flex min-w-0 cursor-pointer items-center gap-3">
          <Input
            id={id}
            type="file"
            accept={accept}
            multiple={multiple}
            className="sr-only"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              if (multiple && onSelectMany) onSelectMany(files);
              else if (files[0]) onSelect(files[0]);
              event.target.value = "";
            }}
          />
          <Upload className="size-5 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium" title={fileName ?? undefined}>
              {fileName ?? t("uploadFile")}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {fileName ? t("clickReplace") : t("clickHere")}
            </span>
          </span>
        </label>
        {note && <p className="text-xs leading-relaxed text-muted-foreground">{note}</p>}
        <div className="mt-auto flex min-h-7 items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{detail}</span>
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={onRemove}
              aria-label={t("removeModelAria")}
            >
              <X className="size-3.5" />
              {t("remove")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
