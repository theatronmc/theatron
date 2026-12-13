export type PresetSkinModel = "classic" | "slim";

export interface PresetSkinSummary {
  key: string;
  label: string;
  description: string | null;
  category: string;
  subcategory: string;
  model: PresetSkinModel;
  thumbnailUrl: string;
  available: boolean;
}

export interface PresetSkinDetail extends PresetSkinSummary {
  sourceUrl: string;
}

export interface UpdatePresetSkinInput {
  label: string;
  category: string;
  subcategory: string;
}

export interface PresetSkinPage {
  items: PresetSkinSummary[];
  categories: string[];
  subcategories: string[];
  total: number;
  limit: number;
  offset: number;
}

export type PresetSkinImportBatchPhase =
  | "staging"
  | "processing"
  | "cancelling"
  | "failed"
  | "cancelled";

export type PresetSkinImportCandidateStatus =
  | "staged"
  | "duplicate"
  | "validation_failed"
  | "queued"
  | "running"
  | "imported"
  | "failed"
  | "cancelled";

export interface PresetSkinImportBatchSummary {
  id: string;
  folderLabel: string;
  phase: PresetSkinImportBatchPhase;
  total: number;
  staged: number;
  processed: number;
  failed: number;
  percentage: number;
  canRetry: boolean;
  canCancel: boolean;
  canDismiss: boolean;
  createdAt: string;
}

export interface PresetSkinImportBatchCreated {
  id: string;
  folderLabel: string;
  total: number;
}

export interface PresetSkinImportCandidateStaged {
  id: string;
  status: PresetSkinImportCandidateStatus;
  key: string | null;
  duplicateKey: string | null;
  reason: string | null;
}

export interface CompiledNpcSkin {
  source: "mojang-account" | "preset";
  cacheKey: string;
  model: PresetSkinModel;
  textureValue: string;
  textureSignature: string;
}
