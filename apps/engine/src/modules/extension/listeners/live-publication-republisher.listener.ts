import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { TenantContextService } from "engine/modules/tenancy";
import { type LiveRepublishReason, type LiveRepublishResult, RuntimePublishService } from "engine/modules/authoring";
import {
  EXTENSION_RUNTIME_READY,
  type ExtensionRuntimeReadyEvent,
} from "engine/modules/extension/events/extension-runtime.events.ts";
import { PLATFORM_ACTOR_ID } from "engine/modules/extension/domain/first-party-releases.ts";

export const EXTENSION_LOCK_UPDATE: LiveRepublishReason = {
  code: "extension-lock-update",
  message: "Republished automatically for the server's updated extensions; the content is unchanged.",
  actorUserId: PLATFORM_ACTOR_ID,
};

@Injectable()
export class LivePublicationRepublisher {
  private readonly logger = new Logger(LivePublicationRepublisher.name);
  private readonly settled = new Map<string, string>();
  private readonly running = new Set<string>();

  constructor(
    private readonly ctx: TenantContextService,
    private readonly publish: RuntimePublishService,
  ) {}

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
