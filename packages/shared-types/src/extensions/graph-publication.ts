import type { PublishedExtensionLock } from "./types";
export type { FrozenExtensionResource, PublishedExtensionGraph, PublishedExtensionLock } from "./types";

export const EXTENSION_GRAPH_RUNTIME_CAPABILITY = "flow:extensions-v1";
export const EXTENSION_GRAPH_RESOURCE_KIND = "theatron:flow.graph";
export const EXTENSION_LOCK_RESOURCE_KIND = "theatron:extensions.lock";
/** Hash these fields, then attach lockSha256 to the runtime lock resource body. */
export type ExtensionGraphPublicationLock = Omit<PublishedExtensionLock, "lockSha256">;
