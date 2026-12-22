import {
  inspectItemModelTextures,
  ITEM_PRESENTATION_LIMITS,
  normalizeItemModel,
  type SupportedItemModel,
} from "@apeyron-engineering/shared-types";
import { unzipSync } from "fflate";

export const ITEM_IMPORT_LIMITS = {
  sourceFiles: 512,
  selectedModels: 32,
  archiveBytes: 32 * 1024 * 1024,
  archiveEntries: 512,
  decompressedBytes: 64 * 1024 * 1024,
  concurrentUploads: 4,
} as const;

/** What went wrong with an import source. `message` stays English for logs and tests; the screen says it by `code`. */
export type ItemImportCode =
  | "unsafePath"
  | "noFiles"
  | "maxFiles"
  | "sourcesTooBig"
  | "zipEmptyOrBig"
  | "zipEntryUnreadable"
  | "zipDirectory"
  | "zipSymlink"
  | "archiveTooBig"
  | "archiveTooManyFiles"
  | "zipNoFiles"
  | "duplicatePaths"
  | "noModel"
  | "modelSize"
  | "modelJson"
  | "textureRefs"
  | "modelGeometry"
  | "textureSize"
  | "textureNotPng"
  | "texturePixels"
  | "textureNotDecodable"
  | "textureDimensions"
  | "workerUnavailable"
  | "sourceReplaced"
  | "readFailed";
export type ItemImportParams = Record<string, string | number>;

export class ItemImportError extends Error {
  constructor(
    readonly code: ItemImportCode,
    readonly params: ItemImportParams,
    message: string,
  ) {
    super(message);
    this.name = "ItemImportError";
  }
}

export type ImportFile = { path: string; file: File };
export type TextureMatch = {
  reference: string;
  candidates: ImportFile[];
  selectedPath: string | null;
  status: "matched" | "missing" | "ambiguous";
};
export type ItemImportModel = {
  id: string;
  path: string;
  file: File;
  source: unknown;
  normalized: SupportedItemModel;
  name: string;
  material: string;
  selected: boolean;
  textures: TextureMatch[];
  inactiveOverrideReferences: string[];
};
export type ItemImportDiscovery = {
  models: ItemImportModel[];
  failures: Array<{ modelId: string; error: string; code?: ItemImportCode; params?: ItemImportParams }>;
};

export function normalizeImportPath(raw: string): string {
  const value = raw.normalize("NFC");
  if (
    !value ||
    value.length > 512 ||
    value.includes("\0") ||
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[a-zA-Z]:/.test(value)
  )
    throw new ItemImportError("unsafePath", { path: raw || "(empty)" }, `Unsafe source path: ${raw || "(empty)"}`);
  const parts = value.split("/").filter((part) => part !== "" && part !== ".");
  if (!parts.length || parts.some((part) => part === ".."))
    throw new ItemImportError("unsafePath", { path: raw }, `Unsafe source path: ${raw}`);
  return parts.join("/");
}

export function collectImportFiles(files: File[]): ImportFile[] {
  if (!files.length) throw new ItemImportError("noFiles", {}, "Select at least one JSON or PNG file.");
  if (files.length > ITEM_IMPORT_LIMITS.sourceFiles)
    throw new ItemImportError(
      "maxFiles",
      { max: ITEM_IMPORT_LIMITS.sourceFiles },
      `Maximum ${ITEM_IMPORT_LIMITS.sourceFiles} files per import.`,
    );
  if (files.reduce((total, file) => total + file.size, 0) > ITEM_IMPORT_LIMITS.decompressedBytes)
    throw new ItemImportError("sourcesTooBig", {}, "Sources exceed 64 MiB in total.");
  const result = files.map((file) => ({
    path: normalizeImportPath((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name),
    file,
  }));
  assertUniquePaths(result.map(({ path }) => path));
  return result;
}

/** Validate central-directory budgets and Unix symlink bits before decompression. */
export async function collectZipFiles(file: File): Promise<ImportFile[]> {
  if (!file.size || file.size > ITEM_IMPORT_LIMITS.archiveBytes)
    throw new ItemImportError("zipEmptyOrBig", {}, "ZIP archive is empty or over 32 MiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = inspectZipDirectory(bytes);
  const unpacked = unzipSync(bytes, { filter: ({ name }) => !name.endsWith("/") });
  const files = entries.map(({ raw, path }) => {
    const content = unpacked[raw];
    if (!content) throw new ItemImportError("zipEntryUnreadable", { path }, `Unreadable ZIP entry: ${path}`);
    const type = path.toLowerCase().endsWith(".png")
      ? "image/png"
      : path.toLowerCase().endsWith(".json")
        ? "application/json"
        : "application/octet-stream";
    return { path, file: new File([content], path.split("/").pop()!, { type }) };
  });
  return files.filter(({ path }) => /\.(json|png)$/i.test(path));
}

function inspectZipDirectory(bytes: Uint8Array): Array<{ raw: string; path: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: Array<{ raw: string; path: string }> = [];
  let total = 0;
  for (let offset = 0; offset + 46 <= bytes.length; offset += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const end = offset + 46 + nameLength + extraLength + commentLength;
    if (end > bytes.length) throw new ItemImportError("zipDirectory", {}, "Invalid ZIP directory.");
    const raw = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const externalAttributes = view.getUint32(offset + 38, true);
    const unixMode = externalAttributes >>> 16;
    if ((unixMode & 0o170000) === 0o120000)
      throw new ItemImportError("zipSymlink", { path: raw }, `ZIP symbolic link not supported: ${raw}`);
    const size = view.getUint32(offset + 24, true);
    total += size;
    if (total > ITEM_IMPORT_LIMITS.decompressedBytes)
      throw new ItemImportError("archiveTooBig", {}, "Archive exceeds 64 MiB decompressed.");
    if (!raw.endsWith("/")) entries.push({ raw, path: normalizeImportPath(raw) });
    if (entries.length > ITEM_IMPORT_LIMITS.archiveEntries)
      throw new ItemImportError(
        "archiveTooManyFiles",
        { max: ITEM_IMPORT_LIMITS.archiveEntries },
        `Archive has more than ${ITEM_IMPORT_LIMITS.archiveEntries} files.`,
      );
    offset = end - 1;
  }
  if (!entries.length) throw new ItemImportError("zipNoFiles", {}, "ZIP archive has no readable files.");
  assertUniquePaths(entries.map(({ path }) => path));
  return entries;
}

function assertUniquePaths(paths: string[]) {
  const normalized = paths.map((path) => path.toLocaleLowerCase("en-US"));
  if (new Set(normalized).size !== normalized.length)
    throw new ItemImportError("duplicatePaths", {}, "Duplicate source paths after normalization.");
}

export async function discoverItemModels(files: ImportFile[]): Promise<ItemImportModel[]> {
  const discovery = await discoverItemModelsWithFailures(files);
  if (!discovery.models.length) {
    const first = discovery.failures[0];
    throw first?.code
      ? new ItemImportError(first.code, first.params ?? {}, first.error)
      : new ItemImportError("noModel", {}, first?.error ?? "No supported static Item model found.");
  }
  return discovery.models;
}

export async function discoverItemModelsWithFailures(files: ImportFile[]): Promise<ItemImportDiscovery> {
  const pngs = files.filter(({ path }) => path.toLowerCase().endsWith(".png"));
  await Promise.all(pngs.map(({ file }) => validatePngHeader(file)));
  const models: ItemImportModel[] = [];
  const failures: ItemImportDiscovery["failures"] = [];
  for (const source of files.filter(({ path }) => path.toLowerCase().endsWith(".json"))) {
    if (!source.file.size || source.file.size > ITEM_PRESENTATION_LIMITS.modelBytes) {
      failures.push({
        modelId: source.path,
        error: `Model is empty or over ${ITEM_PRESENTATION_LIMITS.modelBytes / 1024} KiB.`,
        code: "modelSize",
        params: { kib: ITEM_PRESENTATION_LIMITS.modelBytes / 1024 },
      });
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(await source.file.text());
    } catch {
      failures.push({ modelId: source.path, error: "Invalid model JSON.", code: "modelJson" });
      continue;
    }
    const normalized = normalizeItemModel(value, "theatron:preview");
    const inspection = inspectItemModelTextures(value);
    if (!inspection.valid) {
      failures.push({
        modelId: source.path,
        error: `Invalid texture references: ${inspection.code}${inspection.reference ? ` (${inspection.reference})` : ""}.`,
        code: "textureRefs",
        params: { detail: `${inspection.code}${inspection.reference ? ` (${inspection.reference})` : ""}` },
      });
      continue;
    }
    if (!normalized) {
      failures.push({
        modelId: source.path,
        error: "Unsupported model geometry or transforms.",
        code: "modelGeometry",
      });
      continue;
    }
    models.push({
      id: source.path,
      path: source.path,
      file: source.file,
      source: value,
      normalized,
      name: source.path
        .split("/")
        .pop()!
        .replace(/\.json$/i, "")
        .replace(/[_-]+/g, " "),
      material: "minecraft:paper",
      selected: true,
      textures: inspection.references.map((reference) => matchTexture(reference, pngs)),
      inactiveOverrideReferences: inspection.inactiveOverrideReferences,
    });
  }
  return { models, failures };
}

async function validatePngHeader(file: File) {
  if (!file.size || file.size > ITEM_PRESENTATION_LIMITS.textureBytes)
    throw new ItemImportError("textureSize", { name: file.name }, `Texture ${file.name} is empty or over 2 MiB.`);
  const bytes = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, index) => bytes[index] === byte) || bytes.length < 24)
    throw new ItemImportError("textureNotPng", { name: file.name }, `Texture ${file.name} is not a valid PNG.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (!width || !height || width * height > ITEM_PRESENTATION_LIMITS.texturePixels)
    throw new ItemImportError(
      "texturePixels",
      { name: file.name, max: ITEM_PRESENTATION_LIMITS.texturePixels },
      `Texture ${file.name} exceeds ${ITEM_PRESENTATION_LIMITS.texturePixels} pixels.`,
    );
  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new ItemImportError(
        "textureNotDecodable",
        { name: file.name },
        `Texture ${file.name} is not a decodable PNG.`,
      );
    }
    try {
      if (bitmap.width !== width || bitmap.height !== height)
        throw new ItemImportError(
          "textureDimensions",
          { name: file.name },
          `Texture ${file.name} has inconsistent PNG dimensions.`,
        );
    } finally {
      bitmap.close();
    }
  }
}

export function matchTexture(reference: string, pngs: ImportFile[]): TextureMatch {
  const sourcePath = reference.includes(":") ? reference.slice(reference.indexOf(":") + 1) : reference;
  const stem = sourcePath.replace(/^\/+/, "").replace(/\.png$/i, "");
  const exact = pngs.filter(
    ({ path }) => path.replace(/\.png$/i, "") === stem || path.replace(/\.png$/i, "").endsWith(`/${stem}`),
  );
  const basename = stem.split("/").pop()!.toLocaleLowerCase("en-US");
  const candidates = exact.length
    ? exact
    : pngs.filter(
        ({ path }) =>
          path
            .replace(/\.png$/i, "")
            .split("/")
            .pop()!
            .toLocaleLowerCase("en-US") === basename,
      );
  return {
    reference,
    candidates,
    selectedPath: candidates.length === 1 ? candidates[0]!.path : null,
    status: candidates.length === 1 ? "matched" : candidates.length ? "ambiguous" : "missing",
  };
}

export function assignTexture(model: ItemImportModel, reference: string, selectedPath: string): ItemImportModel {
  return {
    ...model,
    textures: model.textures.map((texture) =>
      texture.reference === reference ? { ...texture, selectedPath, status: "matched" } : texture,
    ),
  };
}

export function selectedTextureFile(
  model: ItemImportModel,
  reference: string,
  files: ImportFile[],
): ImportFile | undefined {
  const selected = model.textures.find((texture) => texture.reference === reference)?.selectedPath;
  return selected ? files.find(({ path }) => path === selected) : undefined;
}
