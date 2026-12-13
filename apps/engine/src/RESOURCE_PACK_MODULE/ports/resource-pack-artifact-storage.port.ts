import type {
  ResourcePackArtifact,
  ResourcePackBedrockPack,
  ResourcePackExactTarget,
} from "@apeyron-engineering/shared-types";

export const RESOURCE_PACK_ARTIFACT_STORAGE = Symbol(
  "RESOURCE_PACK_ARTIFACT_STORAGE",
);

export interface StoredResourcePackArtifact {
  objectKey: string;
  publicUrl: string;
}

export interface ResourcePackBedrockFiles {
  pack: Buffer;
  mappings: Buffer;
}

export interface StoredBedrockPack {
  packObjectKey: string;
  packPublicUrl: string;
  mappingsObjectKey: string;
  mappingsPublicUrl: string;
}

export interface ResourcePackArtifactStorage {
  publish(
    bytes: Buffer,
    artifact: ResourcePackArtifact,
  ): Promise<StoredResourcePackArtifact>;
  publishBedrock(
    files: ResourcePackBedrockFiles,
    exactTarget: ResourcePackExactTarget,
    pack: ResourcePackBedrockPack,
  ): Promise<StoredBedrockPack>;
}
