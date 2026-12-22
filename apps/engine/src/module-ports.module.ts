import { Global, Module } from "@nestjs/common";
import { ServerSettingsWriter } from "engine/modules/core";
import { AuthoringModule } from "engine/modules/authoring";
import { ServerSettingsRepository } from "engine/modules/authoring/database/repositories/server-settings.repository.ts";

@Global()
@Module({
  imports: [AuthoringModule],
  providers: [{ provide: ServerSettingsWriter, useExisting: ServerSettingsRepository }],
  exports: [ServerSettingsWriter],
})
export class ModulePortsModule {}
