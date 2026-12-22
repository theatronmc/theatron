import { ExtensionRuntimeRepository } from "engine/modules/extension/database/repositories/extension-runtime.repository.ts";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type {
  DesiredExtensionInstallation,
  ExtensionInstallationView,
} from "@apeyron-engineering/shared-types/extensions";
import { ServerService } from "engine/modules/core";
import { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import { ServerLocalExtensionRepository } from "engine/modules/extension/database/repositories/server-local-extension.repository.ts";
import type { ServerExtensionDesired } from "engine/modules/extension/database/entities/server-extension-desired.entity.ts";
import { resolveExtensionLock } from "engine/modules/extension/domain/resolve-extension-lock.ts";
import {
  knownServerExtensionTarget,
  serverExtensionTarget,
} from "engine/modules/extension/domain/server-extension-target.ts";

@Injectable()
export class ExtensionInstallationService {
  constructor(
    private readonly servers: ServerService,
    private readonly releases: ExtensionReleaseRepository,
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly runtime: ExtensionRuntimeRepository,
    private readonly local: ServerLocalExtensionRepository,
  ) {}

  async selectionForServer(serverId: string) {
    const server = await this.servers.findById(serverId);
    if (!server) return null;
    const target = knownServerExtensionTarget(server);
    const lock = target ? (await this.desired.forServer(serverId))?.dependencyLock : null;
    const releases = lock && lock.target === target ? lock.releases : [];
    return {
      target,
      pluginVersion: server.pluginVersion ?? null,
      releases: releases.map(({ extensionId, version }) => ({ extensionId, version })),
    };
  }

  async get(serverId: string): Promise<ExtensionInstallationView> {
    await this.requireServer(serverId);
    const state = await this.desired.forServer(serverId);
    const [runtime, local] = await Promise.all([this.runtime.status(serverId, state), this.local.viewsFor(serverId)]);
    return { desired: state ? this.summary(state) : null, runtime, local };
  }

  /**
   * Resolves the roots against the server's target and writes the lock under the generation the
   * caller read: the first-party reconciler's one write path.
   */
  async writeLock(serverId: string, expectedGeneration: number, roots: string[], userId: string) {
    const server = await this.requireServer(serverId);
    const lock = await this.resolveLock(roots, serverExtensionTarget(server));
    return this.summary(await this.desired.replace(serverId, expectedGeneration, lock, userId));
  }

  private async resolveLock(rootIds: string[], target: string) {
    const roots = await Promise.all(rootIds.map((id) => this.releases.findVisible(id)));
    const lookup = new Map<string, ReturnType<ExtensionReleaseRepository["findVisibleExact"]>>();
    return resolveExtensionLock(roots, target, (id, version) => {
      const key = `${id}@${version}`;
      if (!lookup.has(key)) {
        if (lookup.size >= 128) throw new BadRequestException("Installation exceeds 128 dependencies");
        lookup.set(key, this.releases.findVisibleExact(id, version, target));
      }
      return lookup.get(key)!;
    });
  }

  private async requireServer(id: string) {
    const server = await this.servers.findById(id);
    if (!server) throw new NotFoundException("Server not found");
    return server;
  }

  private summary(row: ServerExtensionDesired): DesiredExtensionInstallation {
    return {
      generation: row.generation,
      lockDigest: row.lockDigest,
      lock: row.dependencyLock,
      requestedAt: row.requestedAt.toISOString(),
    };
  }
}
