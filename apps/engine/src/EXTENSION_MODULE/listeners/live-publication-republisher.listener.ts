import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import {
  RuntimePublishService,
  type LiveRepublishReason,
  type LiveRepublishResult,
} from "../../AUTHORING_MODULE/services/runtime-publish.service.ts";
import { EXTENSION_RUNTIME_READY, type ExtensionRuntimeReadyEvent } from "../events/extension-runtime.events.ts";
import { PLATFORM_ACTOR_ID } from "../domain/first-party-releases.ts";

export const EXTENSION_LOCK_UPDATE: LiveRepublishReason = {
  code: "extension-lock-update",
  message: "Republished automatically for the server's updated extensions; the content is unchanged.",
  actorUserId: PLATFORM_ACTOR_ID,
};

/**
 * Owner Q26: when the engine moves a server's extension lock (the first-party reconciler, ADR-0114), the live
 * publication follows it without the operator: its own published content, re-bound to the new lock, is recorded by
 * the platform and delivered. Triggered when the plugin reports it runs exactly that lock, not when the lock is
 * written: a running server loads changed jars only at a restart, and a deployment for code it has not loaded fails
 * for good (`extension-code-mismatch`), so delivering at the write would lose it exactly when a restart is needed.
 *
 * Idempotent and loop-free by construction: it compares states (live lock against the reported one, on the recording
 * transaction), records at most one republication per live baseline, never writes the lock, and acts only while the
 * live publication is the latest accepted one. A failure records nothing and changes nothing on the server.
 *
 * Retry: every ready report triggers it, and the plugin repeats its report while linked, so an attempt that threw (a
 * database error, serialization retries spent) or an engine restart is retried within a report interval. `settled`
 * only spares the work for a lock already decided in this process; losing it on a restart costs one more evaluation.
 * Whatever the outcome, the Publication Review derives the outdated-live advisory from stored state.
 */
@Injectable()
export class LivePublicationRepublisher {
  private readonly logger = new Logger(LivePublicationRepublisher.name);
  /** Server ID → the lock (`generation:lockDigest`) whose republish was decided here. */
  private readonly settled = new Map<string, string>();
  private readonly running = new Set<string>();

  constructor(
    private readonly ctx: TenantContextService,
    private readonly publish: RuntimePublishService,
  ) {}

  /** Never throws: it runs off the report path. Returns the outcome, `null` when nothing was decided. */
  @OnEvent(EXTENSION_RUNTIME_READY)
  async onReady(event: ExtensionRuntimeReadyEvent): Promise<LiveRepublishResult | null> {
    const lock = `${event.lock.generation}:${event.lock.lockDigest}`;
    if (this.settled.get(event.serverId) === lock || this.running.has(event.serverId)) return null;
    this.running.add(event.serverId);
    try {
      const result = await this.ctx.runAs(event.tenantId, undefined, () =>
        this.publish.republishLive(event.serverId, EXTENSION_LOCK_UPDATE, event.lock),
      );
      this.settled.set(event.serverId, lock);
      this.report(event, result);
      return result;
    } catch (error) {
      this.logger.warn(
        `Republishing the live publication of server ${event.serverId} for extension lock ${event.lock.lockDigest} failed; ` +
          `retried at its next ready report: ${(error as Error).message}`,
      );
      return null;
    } finally {
      this.running.delete(event.serverId);
    }
  }

  private report(event: ExtensionRuntimeReadyEvent, result: LiveRepublishResult) {
    const server = `server ${event.serverId}`,
      lock = `extension lock ${event.lock.lockDigest}`;
    if (result.status === "republished")
      this.logger.log(`Republished the live publication of ${server} for ${lock} (${result.acquiredDeploymentId}).`);
    else if (result.status === "failed")
      this.logger.warn(
        `The live publication of ${server} cannot follow ${lock}; a manual publish is required: ${result.diagnostics
          .slice(0, 3)
          .map((diagnostic) => diagnostic.message)
          .join(" ")}`,
      );
    else if (result.status === "skipped" && result.reason === "newer-accepted")
      this.logger.warn(
        `The live publication of ${server} was not republished for ${lock}: a newer publication${
          result.latestId ? ` (${result.latestId})` : ""
        } is accepted and not live yet. If it was built for older extensions it will not apply; ` +
          "the Publication Review tells the operator to publish again.",
      );
    else if (result.status === "superseded")
      this.logger.log(
        `The live publication of ${server} was not republished for ${lock}: the installation changed meanwhile; its own ready report decides.`,
      );
  }
}
