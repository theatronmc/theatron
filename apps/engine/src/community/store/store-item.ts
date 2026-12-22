import {
  BEDROCK_COVERAGE_LEVELS,
  CUSTOM_ITEM_NAMESPACE,
  ITEM_PRESENTATION_LIMITS,
  validateContentDefinitionV2,
  type BedrockCoverage,
  type ContentDefinitionDocument,
} from "@apeyron-engineering/shared-types";
import type { ManifestFile, StoreInstallFailure, StoreItemDocument } from "@apeyron-engineering/store-contract";
import {
  ITEM_DOCUMENT_PATH,
  itemAssetPath,
  storeItemDocumentSchema,
} from "@apeyron-engineering/store-contract/schemas";

export const ITEM_DOCUMENT_BYTES = 2 * 1024 * 1024;
export const ITEM_FILES = 1 + ITEM_PRESENTATION_LIMITS.textures + 1;

const ASSET_PATH = /^assets\/([0-9a-f]{64})\.(png|json)$/;

export function fileLimit(path: string): number | null {
  if (path === ITEM_DOCUMENT_PATH) return ITEM_DOCUMENT_BYTES;
  const asset = ASSET_PATH.exec(path);
  if (!asset) return null;
  return asset[2] === "png" ? ITEM_PRESENTATION_LIMITS.textureBytes : ITEM_PRESENTATION_LIMITS.modelBytes;
}

export function checkItemFiles(files: readonly ManifestFile[]): StoreInstallFailure | null {
  if (files.length > ITEM_FILES || !files.some((file) => file.path === ITEM_DOCUMENT_PATH)) return "content-invalid";
  for (const file of files) {
    const limit = fileLimit(file.path);
    if (limit === null) return "content-invalid";
    if (file.size > limit) return "too-large";
  }
  return null;
}

export interface DeliveredItem {
  item: StoreItemDocument;
  body: Omit<ContentDefinitionDocument, "id">;
  coverage: BedrockCoverage | null;
  assets: { sha256: string; contentType: "image/png" | "application/json"; size: number }[];
}

export function deliveredItem(document: Uint8Array, files: readonly ManifestFile[]): DeliveredItem | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(document));
  } catch {
    return null;
  }
  const item = storeItemDocumentSchema.safeParse(parsed).data;
  if (!item) return null;
  const coverage = item.bedrockCoverage;
  if (coverage && !(BEDROCK_COVERAGE_LEVELS as readonly string[]).includes(coverage.level)) return null;
  const body = item.document as Omit<ContentDefinitionDocument, "id">;
  if (!validateContentDefinitionV2({ ...body, id: `${CUSTOM_ITEM_NAMESPACE}:${item.slug}` }).valid) return null;

  const byPath = new Map(files.map((file) => [file.path, file]));
  const assets: DeliveredItem["assets"] = [];
  for (const binding of body.assets ?? []) {
    const kind = binding.kind;
    if ((kind !== "texture" && kind !== "model") || typeof binding.sha256 !== "string") return null;
    const file = byPath.get(itemAssetPath(binding.sha256, kind));
    if (!file || file.sha256 !== binding.sha256) return null;
    if (!assets.some((asset) => asset.sha256 === file.sha256)) {
      assets.push({
        sha256: file.sha256,
        contentType: kind === "texture" ? "image/png" : "application/json",
        size: file.size,
      });
    }
  }
  if (assets.length + 1 !== files.length) return null;
  return {
    item,
    body,
    coverage: coverage ? { level: coverage.level as BedrockCoverage["level"], reasons: coverage.reasons } : null,
    assets,
  };
}
