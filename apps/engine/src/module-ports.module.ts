import { Global, Module } from "@nestjs/common";
import { ServerSettingsWriter } from "engine/modules/core";
import { AuthoringModule } from "engine/modules/authoring";
import { ServerSettingsRepository } from "engine/modules/authoring/database/repositories/server-settings.repository.ts";

/**
 * Binds a port that a lower module owns to the higher module that implements it. Core declares
 * `ServerSettingsWriter`; authoring stores the settings beside the server row and implements it.
 * The application is the one place that sees both, so the binding lives here. A missing
 * implementation fails when the application boots, because core's `ServerService` injects the port.
 */
@Global()
@Module({
  imports: [AuthoringModule],
  providers: [{ provide: ServerSettingsWriter, useExisting: ServerSettingsRepository }],
  exports: [ServerSettingsWriter],
})
export class ModulePortsModule {}
