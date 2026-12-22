import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { RuntimeHostCapabilitiesRegistry } from "engine/modules/authoring";
import { ServerSessionRepository } from "engine/modules/gateway/database/repositories/server-session.repository.ts";

/** Current, fresh, tenant-owned installation/session evidence, shared by every engine replica. */
@Injectable()
export class RuntimeHostCapabilitiesService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: RuntimeHostCapabilitiesRegistry,
    private readonly sessions: ServerSessionRepository,
  ) {}
  onModuleInit() {
    this.unregister = this.registry.register(
      async (serverId) => (await this.sessions.currentForServer(serverId))?.runtimeCapabilities ?? null,
    );
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
