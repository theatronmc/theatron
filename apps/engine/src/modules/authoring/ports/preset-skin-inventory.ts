export interface PresetSkinMetadata {
  key: string;
  label: string;
  description: string | null;
  category: string;
  subcategory: string | null;
}

export abstract class PresetSkinInventory {
  abstract hasKey(key: string): Promise<boolean>;
  abstract availableMetadata(): Promise<PresetSkinMetadata[]>;
}
