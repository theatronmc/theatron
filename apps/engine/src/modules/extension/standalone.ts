import type { DataSource } from "typeorm";
import type { S3Service } from "engine/modules/s3";
import { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import { ExtensionCatalogService } from "engine/modules/extension/services/extension-catalog.service.ts";

/** @public */
export function extensionCatalogOn(dataSource: DataSource, storage: S3Service): ExtensionCatalogService {
  return new ExtensionCatalogService(new ExtensionReleaseRepository(dataSource), storage);
}
