import type { ExtensionDiagnostic } from "./types";

/** Advisory settings validation. Neither whole-graph validity nor an execution/publication grant. */
export interface ExtensionEntryPreflight {
  kind: "entry-configuration";
  valid: boolean;
  diagnostics: ExtensionDiagnostic[];
  identity: {
    generation: number;
    lockDigest: string;
    target: string;
    /** Null for an extension the server loads from its local folder. */
    releaseId: string | null;
    manifestSha256: string;
    artifactSha256: string;
    entryId: string;
    revision: number;
    entrySha256: string;
  };
}
