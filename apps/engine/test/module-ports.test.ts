import "reflect-metadata";
import { describe, expect, test } from "bun:test";
import { Module, type Provider } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { ServerService, ServerSettingsWriter } from "engine/modules/core";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import { USAGE_POLICY } from "engine/modules/tenancy";
import { ServerSettingsRepository } from "engine/modules/authoring/database/repositories/server-settings.repository.ts";
import { ModulePortsModule } from "engine/module-ports.module.ts";
import { workspaceModules } from "engine/registered-modules.ts";

/** Boots a container that holds `providers` only, the way the application boots its modules. */
function boot(providers: Provider[]) {
  class Container {}
  Module({ providers })(Container);
  return NestFactory.createApplicationContext(Container, { logger: false, abortOnError: false });
}

const serverServiceDependencies: Provider[] = [
  ServerService,
  { provide: ServerRepository, useValue: {} },
  { provide: USAGE_POLICY, useValue: {} },
  { provide: EventEmitter2, useValue: new EventEmitter2() },
];

describe("a port that a lower module owns and a higher module implements", () => {
  test("core's ServerService fails to boot when nothing implements ServerSettingsWriter", async () => {
    await expect(boot(serverServiceDependencies)).rejects.toThrow("ServerSettingsWriter");
  });

  test("the binding in the application's wiring module satisfies it", async () => {
    const writer = { updateServerAndSettings: () => Promise.resolve() };
    const providers = Reflect.getMetadata("providers", ModulePortsModule) as unknown[];
    expect(providers).toContainEqual({ provide: ServerSettingsWriter, useExisting: ServerSettingsRepository });
    const context = await boot([...serverServiceDependencies, { provide: ServerSettingsWriter, useValue: writer }]);
    expect(context.get(ServerService)).toBeInstanceOf(ServerService);
    await context.close();
  });

  test("the wiring module is one of the application's modules", () => {
    expect(workspaceModules).toContain(ModulePortsModule);
  });
});
