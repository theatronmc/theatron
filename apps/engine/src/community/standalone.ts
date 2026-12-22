import type { DataSource } from "typeorm";
import { InstallationRepository } from "./installation.repository.ts";
import { SettingsRepository } from "./reporting/settings.repository.ts";

export function installationOn(dataSource: DataSource): InstallationRepository {
  return new InstallationRepository(dataSource);
}

export function reportingSettingsOn(dataSource: DataSource): SettingsRepository {
  return new SettingsRepository(dataSource);
}
