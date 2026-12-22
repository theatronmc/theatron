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

export interface ExtensionLockRef {
  generation: number;
  lockDigest: string;
}

export interface ServerRuntimeRebindOptions {
  manager?: EntityManager;
  expectedLock?: ExtensionLockRef;
}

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
