import {
  ITEM_PRESENTATION_LIMITS,
  inspectItemModelTextures,
  normalizeItemModel,
} from "@apeyron-engineering/shared-types";
import { matchTexture } from "@/components/item-editor/item-import";
import type { ItemEditorState } from "./use-item-editor-state";

export function itemFileImportActions(isEditing: boolean, state: ItemEditorState) {
  const {
    t,
    setError,
    setReading,
    setTextureAssignments,
    model,
    textureAssignments,
    setModel,
    setModelRemoved,
    setZipFile,
    setZipModelId,
    setZipOperationId,
    zipImport,
    setDragging,
  } = state;

  async function inspectTexture(file: File): Promise<File> {
    if (!file.size || file.size > ITEM_PRESENTATION_LIMITS.textureBytes) {
      throw new Error(t("errors.textureEmpty"));
    }
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte))
      throw new Error(t("errors.notPng"));
    const bitmap = await createImageBitmap(file);
    if (bitmap.width * bitmap.height > ITEM_PRESENTATION_LIMITS.texturePixels) {
      bitmap.close();
      throw new Error(t("errors.texturePixels", { max: ITEM_PRESENTATION_LIMITS.texturePixels }));
    }
    bitmap.close();
    return file;
  }

  async function selectTexture(file: File) {
    setError(null);
    setReading(true);
    try {
      const inspected = await inspectTexture(file);
      setTextureAssignments((current) =>
        current.length
          ? current.map((assignment, index) => (index === 0 ? { ...assignment, file: inspected } : assignment))
          : [{ reference: "layer0", file: inspected }],
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("errors.invalidPng"));
    } finally {
      setReading(false);
    }
  }

  async function selectTextures(files: File[]) {
    setError(null);
    setReading(true);
    try {
      const inspected = await Promise.all(files.slice(0, ITEM_PRESENTATION_LIMITS.textures).map(inspectTexture));
      if (!inspected.length) throw new Error(t("errors.atLeastOne"));
      const references =
        model?.references ?? inspected.map((_file, index) => textureAssignments[index]?.reference ?? `layer${index}`);
      const candidates = inspected.map((file) => ({ path: file.name, file }));
      setTextureAssignments(
        references.map((reference, index) => {
          if (!model) return { reference, file: inspected[index] };
          const matched = matchTexture(reference, candidates);
          return {
            reference,
            file: matched.selectedPath ? candidates.find(({ path }) => path === matched.selectedPath)?.file : undefined,
          };
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("errors.invalidPngs"));
    } finally {
      setReading(false);
    }
  }

  async function selectModel(file: File) {
    setError(null);
    if (!file.size || file.size > ITEM_PRESENTATION_LIMITS.modelBytes) {
      setError(t("errors.modelEmpty", { kb: ITEM_PRESENTATION_LIMITS.modelBytes / 1024 }));
      return;
    }
    setReading(true);
    try {
      const value: unknown = JSON.parse(await file.text());
      const normalized = normalizeItemModel(value, "theatron:preview");
      const inspection = inspectItemModelTextures(value);
      if (!normalized) throw new Error(t("errors.modelUnsupported"));
      if (!inspection.valid) throw new Error(t("errors.textureRefs", { code: inspection.code }));
      const currentByReference = new Map(textureAssignments.map((assignment) => [assignment.reference, assignment]));
      const candidates = textureAssignments.flatMap(({ file }) => (file ? [{ path: file.name, file }] : []));
      setTextureAssignments(
        inspection.references.map((reference, index) => {
          const exact = currentByReference.get(reference);
          if (exact) return exact;
          const matched = matchTexture(reference, candidates);
          const matchedFile = matched.selectedPath
            ? candidates.find(({ path }) => path === matched.selectedPath)?.file
            : undefined;
          const singleTextureFallback =
            !isEditing && inspection.references.length === 1 ? textureAssignments[index]?.file : undefined;
          return { reference, file: matchedFile ?? singleTextureFallback };
        }),
      );
      setModel({
        file,
        model: normalized,
        source: value,
        references: inspection.references,
        inactiveOverrideReferences: inspection.inactiveOverrideReferences,
      });
      setModelRemoved(false);
    } catch (cause) {
      let message = t("errors.invalidModel");
      if (cause instanceof SyntaxError) message = t("errors.notJson");
      else if (cause instanceof Error) message = cause.message;
      setError(message);
    } finally {
      setReading(false);
    }
  }

  function selectArchive(file: File) {
    setError(null);
    setZipFile(file);
    setZipModelId(null);
    setZipOperationId(crypto.randomUUID());
    void zipImport.loadSource("zip", [file]);
  }

  async function replaceTexture(index: number, file: File) {
    setError(null);
    try {
      const inspected = await inspectTexture(file);
      setTextureAssignments((current) =>
        current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, file: inspected } : entry)),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("errors.invalidTexture"));
    }
  }

  function handleDragOver(event: React.DragEvent<HTMLElement>, target: "texture" | "model" | "archive") {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(target);
  }

  function handleDragLeave(event: React.DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setDragging(null);
  }

  function handleDrop(event: React.DragEvent<HTMLElement>, target: "texture" | "model" | "archive") {
    event.preventDefault();
    setDragging(null);
    const files = [...(event.dataTransfer.files ?? [])];
    const [first] = files;
    if (!first) return;
    if (target === "texture") void selectTextures(files);
    else if (target === "model") void selectModel(first);
    else selectArchive(first);
  }

  return {
    replaceTexture,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    selectArchive,
    selectTexture,
    selectTextures,
    selectModel,
  };
}

export type ItemFileImportActions = ReturnType<typeof itemFileImportActions>;
