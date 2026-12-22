import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type {
  AuthoringResourceDiagnostic,
  RuntimeResource,
  PublishCaptureCandidate,
  RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";

export interface ServerRuntimeContribution {
  source: unknown;
  resources: RuntimeResource[];
  diagnostics?: AuthoringResourceDiagnostic[];
}

/** One extension installation of a server: its desired generation and the digest of its lock. */
export interface ExtensionLockRef {
  generation: number;
  lockDigest: string;
}

export interface ServerRuntimeRebindOptions {
  /** Read on this transaction; without it the contributor opens its own. */
  manager?: EntityManager;
  /** The installation the re-bind must target; another one found on `manager` means `superseded`. */
  expectedLock?: ExtensionLockRef;
}

/**
 * A contributor's resources of an already published manifest, bound again to the server's current state: the
 * replacements by resource key and the contribution's new `source` (as `capture` reports it), why they cannot be, or
 * `superseded` when the server's state is no longer the expected one. `null` when its resources need no change.
 */
export type ServerRuntimeRebind =
  | { status: "rebound"; resources: RuntimeResource[]; source: unknown }
  | { status: "failed"; diagnostics: AuthoringResourceDiagnostic[] }
  | { status: "superseded" };

export type ServerRuntimeRebindResult =
  | { status: "current" }
  | { status: "rebound"; resources: RuntimeResource[]; sources: unknown[] }
  | { status: "failed"; diagnostics: AuthoringResourceDiagnostic[] }
  | { status: "superseded" };

export interface ServerRuntimeContributor {
  id: string;
  capture(
    serverId: string,
    manager?: EntityManager,
    source?: PublishCaptureCandidate,
  ): Promise<ServerRuntimeContribution | null>;
  /** Optional: re-binds what this contributor put in a published manifest, from that manifest alone (never the draft). */
  rebind?(
    serverId: string,
    manifest: RuntimeSnapshotManifest,
    options: ServerRuntimeRebindOptions,
  ): Promise<ServerRuntimeRebind | null>;
}

@Injectable()
export class ServerRuntimeContributorRegistry {
  private readonly entries = new Map<string, ServerRuntimeContributor>();

  register(contributor: ServerRuntimeContributor): () => void {
    if (this.entries.has(contributor.id))
      throw new Error(`Server runtime contributor already registered: ${contributor.id}`);
    this.entries.set(contributor.id, contributor);
    return () => this.entries.delete(contributor.id);
  }

  async capture(
    serverId: string,
    manager?: EntityManager,
    source?: PublishCaptureCandidate,
  ): Promise<ServerRuntimeContribution[]> {
    const out: ServerRuntimeContribution[] = [];
    for (const contributor of this.sorted()) {
      const contribution = await contributor.capture(serverId, manager, source);
      if (contribution) out.push(contribution);
    }
    return out;
  }

  /**
   * The published manifest's resources with every contributor's replacements applied, in the manifest's order, and
   * the replaced contributions' sources. `current` when no contributor had anything to replace; any diagnostic means
   * nothing may be recorded, and so does a contributor that found another state than `expectedLock`.
   */
  async rebind(
    serverId: string,
    manifest: RuntimeSnapshotManifest,
    options: ServerRuntimeRebindOptions = {},
  ): Promise<ServerRuntimeRebindResult> {
    const replaced = new Map<string, RuntimeResource>();
    const sources: unknown[] = [];
    const diagnostics: AuthoringResourceDiagnostic[] = [];
    for (const contributor of this.sorted()) {
      const rebound = await contributor.rebind?.(serverId, manifest, options);
      if (!rebound) continue;
      if (rebound.status === "superseded") return rebound;
      if (rebound.status === "failed") {
        diagnostics.push(...rebound.diagnostics);
        continue;
      }
      for (const resource of rebound.resources) replaced.set(resource.key, resource);
      sources.push(rebound.source);
    }
    if (diagnostics.length) return { status: "failed", diagnostics };
    if (!replaced.size) return { status: "current" };
    return {
      status: "rebound",
      resources: manifest.resources.map((resource) => replaced.get(resource.key) ?? resource),
      sources,
    };
  }

  private sorted() {
    return [...this.entries.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
}
