export const RESOURCE_PACK_SOURCE = Symbol("RESOURCE_PACK_SOURCE");

export interface ResourcePackSource {
  read(objectKey: string, maxBytes: number): Promise<Buffer>;
}
