import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import {
  RESOURCE_PACK_BUILD_REQUESTED,
  RESOURCE_PACK_BUILD_RESOLVED,
  type ResourcePackBuildRequestedEvent,
  type ResourcePackBuildResolvedEvent,
} from "../../AUTHORING_MODULE/events/runtime-publication.events.ts";
import {
  RESOURCE_PACK_BUILD_QUEUE,
  type ResourcePackBuildQueue,
} from "../ports/resource-pack-build-queue.port.ts";

@Injectable()
export class ResourcePackBuildRequestedListener {
  private readonly logger = new Logger(ResourcePackBuildRequestedListener.name);
  constructor(
    @Inject(RESOURCE_PACK_BUILD_QUEUE)
    private readonly queue: ResourcePackBuildQueue,
  ) {}

  @OnEvent(RESOURCE_PACK_BUILD_RESOLVED)
  recordResolution(event: ResourcePackBuildResolvedEvent): void {
    this.logger.log({
      event: "resource_pack.build_resolved",
      target: event.exactTarget,
      result: event.result,
    });
  }

  @OnEvent(RESOURCE_PACK_BUILD_REQUESTED)
  async enqueue(event: ResourcePackBuildRequestedEvent): Promise<void> {
    try {
      await this.queue.enqueue({ ...event, enqueuedAtEpochMs: Date.now() });
    } catch (error) {
      this.logger.error({
        event: "resource_pack.enqueue_failed",
        buildId: event.buildId,
        err: error,
      });
    }
  }
}
