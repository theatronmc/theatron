"use client";

import { mapWithConcurrency } from "@/features/studio-items/utils/map-with-concurrency";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import type { CustomItemImportModelResult } from "@apeyron-engineering/shared-types";
import { useImportCustomItems } from "@/features/studio-items/api/custom-items";
import { useUploadAuthoringAsset } from "@/features/authoring-kernel/public";
import {
  ITEM_IMPORT_LIMITS,
  ItemImportError,
  selectedTextureFile,
  type ImportFile,
  type ItemImportCode,
  type ItemImportDiscovery,
  type ItemImportModel,
  type ItemImportParams,
} from "@/components/item-editor/item-import";

type ImportWorkerResult = {
  files: ImportFile[];
  discovery: ItemImportDiscovery;
};

type ImportWork = {
  promise: Promise<ImportWorkerResult>;
  cancel(): void;
};

export function useItemImportSession(serverId: string) {
  const t = useTranslations("ItemImport");
  const errorText = (cause: unknown, fallback: ItemImportCode | "importFailed"): string => {
    if (cause instanceof ItemImportError) return t(`errors.${cause.code}`, cause.params);
    if (cause instanceof Error) return cause.message;
    return fallback === "importFailed" ? t("importFailed") : t(`errors.${fallback}`);
  };
  const upload = useUploadAuthoringAsset();
  const mutation = useImportCustomItems();
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [models, setModels] = useState<ItemImportModel[]>([]);
  const [sourceFailures, setSourceFailures] = useState<ItemImportDiscovery["failures"]>([]);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [results, setResults] = useState<CustomItemImportModelResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef(new Map<File, string>());
  const uploadsByDigest = useRef(new Map<string, Promise<string>>());
  const phase = useRef<"idle" | "source" | "import">("idle");
  const sourceGeneration = useRef(0);
  const activeSource = useRef<ImportWork | null>(null);
  useEffect(
    () => () => {
      sourceGeneration.current += 1;
      activeSource.current?.cancel();
    },
    [],
  );

  async function loadSource(mode: "files" | "zip", sourceFiles: File[]) {
    if (phase.current === "import") return;
    const generation = ++sourceGeneration.current;
    activeSource.current?.cancel();
    const work = processImportSource(mode, sourceFiles);
    activeSource.current = work;
    phase.current = "source";
    setBusy(true);
    setError(null);
    try {
      const { files: nextFiles, discovery } = await work.promise;
      if (generation !== sourceGeneration.current) return;
      setFiles(nextFiles);
      setModels(discovery.models);
      setSourceFailures(
        discovery.failures.map((failure) =>
          failure.code ? { ...failure, error: t(`errors.${failure.code}`, failure.params) } : failure,
        ),
      );
      if (!discovery.models.length && !discovery.failures.length) setError(t("errors.noModel"));
      setResults([]);
      setOperationId(crypto.randomUUID());
      uploaded.current.clear();
      uploadsByDigest.current.clear();
    } catch (cause) {
      if (generation !== sourceGeneration.current) return;
      setFiles([]);
      setModels([]);
      setSourceFailures([]);
      setError(errorText(cause, "readFailed"));
    } finally {
      if (generation === sourceGeneration.current) {
        activeSource.current = null;
        phase.current = "idle";
        setBusy(false);
      }
    }
  }

  async function uploadOnce(file: File) {
    const previous = uploaded.current.get(file);
    if (previous) return previous;
    const digest = await fileDigest(file);
    let pending = uploadsByDigest.current.get(digest);
    if (!pending) {
      pending = upload.mutateAsync(file).then((asset) => asset.hash);
      uploadsByDigest.current.set(digest, pending);
    }
    try {
      const hash = await pending;
      uploaded.current.set(file, hash);
      return hash;
    } catch (cause) {
      if (uploadsByDigest.current.get(digest) === pending) uploadsByDigest.current.delete(digest);
      throw cause;
    }
  }

  function uploadedHash(file: File): string {
    const hash = uploaded.current.get(file);
    if (!hash) throw new Error(t("importFailed"));
    return hash;
  }

  async function runImport(retryOnly = false) {
    if (phase.current !== "idle") return;
    const failed = new Set(results.filter((result) => result.status === "failed").map((result) => result.modelId));
    const chosen = models.filter((model) => model.selected && (!retryOnly || failed.has(model.id)));
    if (!chosen.length) return;
    if (chosen.length > ITEM_IMPORT_LIMITS.selectedModels) {
      setError(t("maxModels", { max: ITEM_IMPORT_LIMITS.selectedModels }));
      return;
    }
    const textureFilesByModel = new Map<string, ImportFile[]>();
    for (const model of chosen) {
      if (model.textures.length === 0 || !model.textures.every((texture) => texture.selectedPath)) continue;
      const resolved = resolveTextureFiles(model, files);
      if (resolved) textureFilesByModel.set(model.id, resolved);
    }
    const ready = chosen.filter((model) => textureFilesByModel.has(model.id));
    const unresolved: CustomItemImportModelResult[] = chosen
      .filter((model) => !ready.includes(model))
      .map((model) => ({ modelId: model.id, status: "failed", error: t("assignTextures") }));
    phase.current = "import";
    setBusy(true);
    setError(null);
    try {
      await mapWithConcurrency(
        files.map(({ file }) => file),
        ITEM_IMPORT_LIMITS.concurrentUploads,
        uploadOnce,
      );
      const sourceFiles = files.map(({ path, file }) => ({ path, assetHash: uploadedHash(file) }));
      const inputs = ready.flatMap((model) => {
        const textureFiles = textureFilesByModel.get(model.id) ?? [];
        const textureHashes = textureFiles.map(({ file }) => uploadedHash(file));
        const [textureHash] = textureHashes;
        if (!textureHash) return [];
        return [
          {
            modelId: model.id,
            item: {
              serverId,
              name: model.name.trim(),
              material: model.material,
              textureHash,
              textureHashes,
              textureAssignments: model.textures.flatMap(({ reference }, index) => {
                const assignedHash = textureHashes[index];
                return assignedHash ? [{ reference, textureHash: assignedHash }] : [];
              }),
              modelHash: uploadedHash(model.file),
            },
          },
        ];
      });
      const response = inputs.length
        ? await mutation.mutateAsync({ operationId, sourceFiles, models: inputs })
        : { operationId, results: [] };
      const next = [...response.results, ...unresolved];
      setResults((previous) =>
        retryOnly ? [...previous.filter((result) => !failed.has(result.modelId)), ...next] : next,
      );
      const successes = next.filter((result) => result.status !== "failed").length;
      if (successes) toast.success(t("imported", { count: successes }));
    } catch (cause) {
      setError(errorText(cause, "importFailed"));
    } finally {
      phase.current = "idle";
      setBusy(false);
    }
  }

  const selected = models.filter((model) => model.selected);
  function toggleModelSelection(modelId: string, next: boolean) {
    if (next && selected.length >= ITEM_IMPORT_LIMITS.selectedModels) {
      setError(t("maxModels", { max: ITEM_IMPORT_LIMITS.selectedModels }));
      return;
    }
    setError(null);
    setModels((current) => current.map((model) => (model.id === modelId ? { ...model, selected: next } : model)));
  }

  return {
    files,
    models,
    setModels,
    sourceFailures,
    results,
    busy,
    error,
    selected,
    retryable: results.some((result) => result.status === "failed"),
    loadSource,
    runImport,
    toggleModelSelection,
    resetOperation: () => {
      setOperationId(crypto.randomUUID());
      setResults([]);
    },
  };
}

function resolveTextureFiles(model: ItemImportModel, files: ImportFile[]): ImportFile[] | null {
  const resolved: ImportFile[] = [];
  for (const { reference } of model.textures) {
    const match = selectedTextureFile(model, reference, files);
    if (!match) return null;
    resolved.push(match);
  }
  return resolved;
}

function processImportSource(mode: "files" | "zip", files: File[]): ImportWork {
  let cancel = () => {};
  const promise = new Promise<ImportWorkerResult>((resolve, reject) => {
    let settled = false;
    const instance = new Worker(new URL("./item-import.worker.ts", import.meta.url), { type: "module" });
    const id = crypto.randomUUID();
    instance.onmessage = (
      event: MessageEvent<
        | ({ id: string; ok: true } & ImportWorkerResult)
        | { id: string; ok: false; error: string; issue?: { code: ItemImportCode; params: ItemImportParams } }
      >,
    ) => {
      if (event.data.id !== id || settled) return;
      settled = true;
      instance.terminate();
      if (event.data.ok) resolve({ files: event.data.files, discovery: event.data.discovery });
      else
        reject(
          event.data.issue
            ? new ItemImportError(event.data.issue.code, event.data.issue.params, event.data.error)
            : new Error(event.data.error),
        );
    };
    instance.onerror = (event) => {
      if (settled) return;
      settled = true;
      instance.terminate();
      reject(new ItemImportError("workerUnavailable", {}, event.message || "Import worker not available."));
    };
    cancel = () => {
      if (settled) return;
      settled = true;
      instance.terminate();
      reject(new ItemImportError("sourceReplaced", {}, "Import replaced by a new source."));
    };
    instance.postMessage({ id, mode, files });
  });
  return { promise, cancel: () => cancel() };
}

async function fileDigest(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
