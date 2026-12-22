import type { DataSource } from "typeorm";
import { InstallationRepository } from "./installation.repository.ts";
import { SettingsRepository } from "./reporting/settings.repository.ts";

// Builders for the setup and recovery commands, which run outside the Nest container on a data
// source they open themselves.

/** The installation's owner and workspace records over `dataSource`. */
export function installationOn(dataSource: DataSource): InstallationRepository {
  return new InstallationRepository(dataSource);
}

/** The usage reporting switch over `dataSource`. */
export function reportingSettingsOn(dataSource: DataSource): SettingsRepository {
  return new SettingsRepository(dataSource);
}
