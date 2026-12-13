import { Injectable, NotFoundException } from "@nestjs/common";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { ResourcePackBuildRepository } from "../../AUTHORING_MODULE/database/repositories/resource-pack-build.repository.ts";
import { ResourcePackBuildOrchestratorService } from "./resource-pack-build-orchestrator.service.ts";

@Injectable()
export class ResourcePackBuildStatusService {
  constructor(
    private readonly servers: ServerRepository,
    private readonly builds: ResourcePackBuildRepository,
    private readonly orchestrator: ResourcePackBuildOrchestratorService,
  ) {}

  async list(serverId: string) {
    await this.requireServer(serverId);
    return Promise.all(
      (await this.builds.listForServer(serverId)).map((build) =>
        this.view(build),
      ),
    );
  }

  async retry(serverId: string, buildId: string) {
    await this.requireServer(serverId);
    const build = await this.builds.findById(buildId);
    if (!build || build.serverId !== serverId)
      throw new NotFoundException("Resource-pack build not found");
    return this.view(await this.orchestrator.retry(buildId));
  }

  private async requireServer(serverId: string): Promise<void> {
    if (!(await this.servers.findById(serverId)))
      throw new NotFoundException("Server not found");
  }

  private view(
    build: NonNullable<
      Awaited<ReturnType<ResourcePackBuildRepository["findById"]>>
    >,
  ) {
    const artifact = build.artifact;
    return {
      id: build.id,
      status: build.status,
      exactTarget: build.exactTarget,
      presentationInputHash: build.presentationInputHash,
      attemptCount: build.attemptCount,
      maxAttempts: build.maxAttempts,
      failureCode: build.failureCode,
      diagnostics: build.diagnostics,
      createdAt: build.createdAt.toISOString(),
      updatedAt: build.updatedAt.toISOString(),
      artifact: artifact
        ? {
            url: artifact.publicUrl,
            sha256: artifact.artifactSha256,
            minecraftSha1: artifact.minecraftSha1,
            sizeBytes: Number(artifact.sizeBytes),
          }
        : null,
      bedrock: build.bedrockOutcome,
    };
  }
}
