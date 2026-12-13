import type {
  ResourcePackArtifact,
  ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";

import type { ResourcePackBedrockFiles } from "./resource-pack-artifact-storage.port.ts";

export const RESOURCE_PACK_COMPILER = Symbol("RESOURCE_PACK_COMPILER");

export class ResourcePackCompilerFailure extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = "ResourcePackCompilerFailure";
  }
}

export interface ResourcePackCompilerResult {
  bytes: Buffer;
  artifact: ResourcePackArtifact;
  /** The Bedrock Pack's files, present exactly when `artifact.bedrock.pack` is. */
  bedrock?: ResourcePackBedrockFiles;
}

export interface ResourcePackCompiler {
  /** An aborted `signal` stops the compile and its child processes; the promise then rejects. */
  compile(
    input: ResourcePackBuildInput,
    sources: Map<string, Buffer>,
    signal?: AbortSignal,
  ): Promise<ResourcePackCompilerResult>;
}
