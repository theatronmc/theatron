import type { ExtensionEntry } from "./types";
import type { ExtensionOrigin } from "./local-extensions";

export interface ExtensionNodeSummary {
  entryId: string;
  revision: number;
  family: ExtensionEntry["family"];
  scopes: ExtensionEntry["scopes"];
  label: string;
  description: string;
  /** Null for an extension the server loads from its local folder. */
  releaseId: string | null;
  origin: ExtensionOrigin;
  extensionTitle: string;
  extensionVersion: string;
}

export interface ExtensionNodeCatalog {
  generation: number;
  lockDigest: string;
  target: string;
  entries: ExtensionNodeSummary[];
  nextCursor: string | null;
}

export interface SelectedExtensionEntry {
  generation: number;
  lockDigest: string;
  target: string;
  releaseId: string | null;
  origin: ExtensionOrigin;
  extensionId: string;
  manifestSha256: string;
  artifactSha256: string;
  entry: ExtensionEntry;
}
