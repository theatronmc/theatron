"use client";

import { useRef, useState } from "react";
import { Archive, LoaderCircle, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  formatPackMegabytes,
  RESOURCE_PACK_LIMITS,
  type ServerResourcePackArchive,
} from "@apeyron-engineering/shared-types";
import { IconSwap, Presence } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";
import { useUploadAuthoringAsset, useLatestResourcePackBuild } from "@/features/authoring-kernel/public";
import { describeBedrockConversion, type BedrockConversionView } from "./bedrock-conversion";
import { useWorkspacePolicy } from "@/api/workspace-policy";
import { ImmediateSettingBadge } from "@/components/ui/immediate-setting-badge";

function dropzoneStateClass(busy: boolean, dragging: boolean): string {
  if (busy) return "cursor-wait border-border opacity-70";
  return dragging
    ? "cursor-copy border-primary bg-primary/10"
    : "cursor-pointer border-border hover:border-primary/60 hover:bg-overlay";
}

function ArchiveGlyph({ busy, hasArchive }: Readonly<{ busy: boolean; hasArchive: boolean }>) {
  if (busy) return <LoaderCircle className="text-primary size-6 animate-spin" />;
  return hasArchive ? <Archive className="text-primary size-6" /> : <Upload className="text-primary size-6" />;
}

export function ResourcePackArchiveCard({
  serverId,
  value,
  onChange,
  publishing = false,
}: Readonly<{
  serverId: string;
  value: ServerResourcePackArchive | null;
  onChange: (value: ServerResourcePackArchive | null) => void;
  publishing?: boolean;
}>) {
  const t = useTranslations("ResourcePackArchive");
  const bedrockT = useTranslations("BedrockSupport");
  const upload = useUploadAuthoringAsset();
  // The size limit includes bundled animations.
  const { state, values } = useWorkspacePolicy();
  const message = useTranslations("WorkspaceLimits");
  const limitBytes = values?.["resource-pack.max-bytes"];
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState(false);

  const uploading = upload.isPending;
  const bedrock = useLatestResourcePackBuild(serverId)?.bedrock;
  const conversion = value && bedrock ? describeBedrockConversion(bedrock, bedrockT) : null;
  const busy = uploading || publishing || limitBytes === undefined;

  async function uploadArchive(file: File) {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      toast.error(t("errorNotZip"));
      return;
    }
    if (file.size > RESOURCE_PACK_LIMITS.assetBytes) {
      toast.error(t("errorTooBig"));
      return;
    }
    if (limitBytes === undefined) return;
    if (file.size > limitBytes) {
      toast.error(t("errorPlanLimit", { size: formatPackMegabytes(limitBytes) }));
      return;
    }
    try {
      const asset = await upload.mutateAsync(file);
      if (asset.contentType !== "application/zip") {
        toast.error(t("errorInvalidZip"));
        return;
      }
      setRemoving(false);
      onChange({ assetHash: asset.hash, filename: asset.filename });
      toast.success(t("uploaded"));
    } catch (error) {
      toast.error(error instanceof Error ? t("uploadFailedWith", { message: error.message }) : t("uploadFailed"));
    }
  }

  function handleRemove() {
    setRemoving(true);
    onChange(null);
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void uploadArchive(file);
  }

  let statusLabel: string | null = null;
  if (uploading) statusLabel = t("uploading");
  else if (publishing) statusLabel = removing ? t("removing") : t("publishing");
  const stateKey = state === "pending" ? "pending" : "unavailable";
  const idleKey = value ? "value" : "empty";
  const idleSwapKey = value ? "archive" : "upload";
  let summary: React.ReactNode;
  if (statusLabel) {
    summary = <span className="text-sm font-medium">{statusLabel}</span>;
  } else if (value) {
    summary = (
      <>
        <span className="max-w-full truncate text-sm font-medium">{value.filename}</span>
        <span className="text-muted-foreground text-xs">{t("replace")}</span>
      </>
    );
  } else {
    summary = (
      <>
        <span className="text-sm font-medium">{t("dragHere")}</span>
        <span className="text-muted-foreground text-xs">{t("orClick")}</span>
      </>
    );
  }

  return (
    <section className="bg-background/40 rounded-[28px] p-4 sm:p-5">
      <div className="mb-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{t("title")}</h2>
          <ImmediateSettingBadge />
        </div>
        <p className="text-muted-foreground text-sm">
          {t("hint")}
          {limitBytes !== undefined ? t("planAllows", { size: formatPackMegabytes(limitBytes) }) : message(stateKey)}
        </p>
      </div>
      <div
        data-testid="resource-pack-dropzone"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-disabled={busy}
        className={cn(
          "glass flex min-h-28 w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed p-6 text-center transition-colors",
          dropzoneStateClass(busy, dragging),
        )}
      >
        <label
          htmlFor="resource-pack-input"
          className={cn("flex w-full flex-col items-center gap-1", busy ? "pointer-events-none" : "cursor-pointer")}
        >
          <Input
            ref={fileInput}
            id="resource-pack-input"
            aria-label={t("zipAria")}
            type="file"
            accept="application/zip,.zip"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void uploadArchive(file);
            }}
          />
          <IconSwap swapKey={busy ? "busy" : idleSwapKey}>
            <ArchiveGlyph busy={busy} hasArchive={!!value} />
          </IconSwap>
          {/* The words under the icon change with it: a block, so they fade in as one. The key is the
              state, not the file name, so picking another pack does not replay it. */}
          <CrossFade
            contentKey={statusLabel ? `busy:${statusLabel}` : idleKey}
            className="flex w-full flex-col items-center gap-1"
          >
            {summary}
          </CrossFade>
        </label>
        <Presence show={!!value && !busy} enter="fade">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("removeAria")}
            onClick={(event) => {
              event.stopPropagation();
              handleRemove();
            }}
            className="text-muted-foreground hover:text-destructive-text mt-3 h-7 px-2 text-xs"
          >
            <Trash2 className="size-3.5" />
            {t("remove")}
          </Button>
        </Presence>
      </div>
      <Presence show={!!conversion}>{conversion ? <BedrockConversionLine view={conversion} /> : null}</Presence>
    </section>
  );
}

function BedrockConversionLine({ view }: Readonly<{ view: BedrockConversionView }>) {
  const t = useTranslations("ResourcePackArchive");
  if (!view.skipped.length && !view.extras) return <p className="text-muted-foreground mt-3 text-sm">{view.summary}</p>;
  return (
    <details className="mt-3 text-sm">
      <summary className="text-muted-foreground cursor-pointer">{view.summary}</summary>
      {view.extras ? <p className="text-muted-foreground mt-2">{view.extras}</p> : null}
      {view.skipped.length ? (
        <ul aria-label={t("skippedAria")} className="text-muted-foreground mt-2 space-y-1">
          {view.skipped.map(({ path, label }) => (
            <li key={path} className="flex flex-wrap gap-x-2">
              <span className="font-mono text-xs break-all">{path}</span>
              <span>{label}</span>
            </li>
          ))}
          {view.more ? <li>{t("more", { count: view.more })}</li> : null}
        </ul>
      ) : null}
    </details>
  );
}
