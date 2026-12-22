import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ServerModuleRequirementsRegistry } from "../../CORE_MODULE/services/server-module-requirements.registry.ts";
import { ServerExtensionDesiredRepository } from "../database/repositories/server-extension-desired.repository.ts";

@Injectable()
export class ExtensionModuleRequirementsProvider implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ServerModuleRequirementsRegistry,
    private readonly desired: ServerExtensionDesiredRepository,
  ) {}

  onModuleInit() {
    this.unregister = this.registry.register(
      "extensions",
      async (serverId) => (await this.desired.forServer(serverId))?.dependencyLock.modules ?? [],
    );
  }
  onModuleDestroy() {
    this.unregister?.();
  }
}
