import type { DataSource } from "typeorm";
import type { S3Service } from "engine/modules/s3";
import { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import { ExtensionCatalogService } from "engine/modules/extension/services/extension-catalog.service.ts";

// Builders for code that runs outside the Nest container, such as a release script that opens its
// own data source.

/**
 * The catalog service over `dataSource`.
 *
 * @public
 */
export function extensionCatalogOn(dataSource: DataSource, storage: S3Service): ExtensionCatalogService {
  return new ExtensionCatalogService(new ExtensionReleaseRepository(dataSource), storage);
}
