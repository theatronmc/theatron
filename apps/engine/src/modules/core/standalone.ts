import { EventEmitter2 } from "@nestjs/event-emitter";
import type { DataSource } from "typeorm";
import { TenantContextService } from "engine/modules/tenancy";
import type { S3Service } from "engine/modules/s3";
import { BedrockProviderSetRepository } from "engine/modules/core/database/repositories/bedrock-provider-set.repository.ts";
import { BedrockUpstreamArtifactRepository } from "engine/modules/core/database/repositories/bedrock-upstream-artifact.repository.ts";
import { PluginReleaseRepository } from "engine/modules/core/database/repositories/plugin-release.repository.ts";
import { ServerRepository } from "engine/modules/core/database/repositories/server.repository.ts";
import type { BedrockProviderSets } from "engine/modules/core/ports/bedrock-provider-sets.ts";
import type { BedrockUpstreamArtifacts } from "engine/modules/core/ports/bedrock-upstream-artifacts.ts";
import { BedrockPlanService } from "engine/modules/core/services/bedrock-plan.service.ts";
import { PluginReleaseService } from "engine/modules/core/services/plugin-release.service.ts";

// Builders for code that runs outside the Nest container, such as a release script that opens its
// own data source.

/** @public */
export function bedrockProviderSetsOn(dataSource: DataSource): BedrockProviderSets {
  return new BedrockProviderSetRepository(dataSource);
}

/** @public */
export function bedrockUpstreamArtifactsOn(dataSource: DataSource): BedrockUpstreamArtifacts {
  return new BedrockUpstreamArtifactRepository(dataSource);
}

/**
 * The plugin release service over `dataSource`, with the Bedrock plan it resolves releases against.
 *
 * @public
 */
export function pluginReleaseServiceOn(dataSource: DataSource, storage: S3Service): PluginReleaseService {
  const servers = new ServerRepository(dataSource, new TenantContextService());
  return new PluginReleaseService(
    new PluginReleaseRepository(dataSource),
    servers,
    storage,
    new EventEmitter2(),
    new BedrockPlanService(
      new BedrockProviderSetRepository(dataSource),
      new BedrockUpstreamArtifactRepository(dataSource),
      servers,
    ),
  );
}
