import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { ServerModulePlanRequirementsService } from "../../GATEWAY_MODULE/services/server-module-plan-requirements.service.ts";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import type { ServerInstallation } from "../../GATEWAY_MODULE/database/entities/server-installation.entity.ts";
import type { ExtensionRuntimeObservation, LocalExtensionSync } from "@apeyron-engineering/shared-types/extensions";
import { ExtensionRuntimeRepository } from "../database/repositories/extension-runtime.repository.ts";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { EXTENSION_RUNTIME_READY, type ExtensionRuntimeReadyEvent } from "../events/extension-runtime.events.ts";

@Injectable()
export class ExtensionRuntimeService {
  constructor(
    private readonly pluginReleases: PluginReleaseService,
    private readonly moduleRequirements: ServerModulePlanRequirementsService,
    private readonly runtime: ExtensionRuntimeRepository,
    private readonly context: TenantContextService,
    private readonly s3: S3Service,
    private readonly events: EventEmitter2,
  ) {}

  desired(installation: ServerInstallation, sessionId: string) {
    return this.context.runAs(installation.tenantId, undefined, () =>
      this.runtime.desiredForRuntime({
        serverId: installation.serverId,
        installationId: installation.id,
        sessionId,
      }),
    );
  }

  distribution(installation: ServerInstallation, input: { sessionId: string; generation: number; lockDigest: string }) {
    return this.context.runAs(installation.tenantId, undefined, () =>
      this.runtime.distribution(
        {
          serverId: installation.serverId,
          installationId: installation.id,
          sessionId: input.sessionId,
        },
        input.generation,
        input.lockDigest,
        async ({ localDevelopment, ...metadata }) =>
          localDevelopment
            ? this.pluginReleases.resolveLocalLinkPayload({
                minecraftVersion: metadata.minecraftVersion,
                installedTarget: metadata.installedTarget,
                bedrock: (await this.moduleRequirements.forServer(installation.tenantId, installation.serverId))
                  .bedrock,
              })
            : this.pluginReleases.resolveLinkPayload({
                ...metadata,
                protocol: GATEWAY_PROTOCOL_VERSION,
                ...(await this.moduleRequirements.forServer(installation.tenantId, installation.serverId)),
              }),
      ),
    );
  }

  async report(installation: ServerInstallation, report: ExtensionRuntimeObservation) {
    const accepted = await this.context.runAs(installation.tenantId, undefined, () =>
      this.runtime.observe(
        { serverId: installation.serverId, installationId: installation.id, sessionId: report.sessionId },
        report,
      ),
    );
    // Every ready report, not only a session's first: the plugin repeats it periodically, which is what retries a
    // republish that failed or was lost with an engine restart. Not awaited: it never delays or fails the report.
    if (report.state === "ready")
      this.events.emit(EXTENSION_RUNTIME_READY, {
        tenantId: installation.tenantId,
        serverId: installation.serverId,
        lock: { generation: report.generation, lockDigest: report.lockDigest },
      } satisfies ExtensionRuntimeReadyEvent);
    return accepted;
  }

  /** Untrusted: the engine learns what a server found in its local folder and grants it nothing. */
  reportLocal(installation: ServerInstallation, report: LocalExtensionSync) {
    return this.context.runAs(installation.tenantId, undefined, () =>
      this.runtime.observeLocal(
        { serverId: installation.serverId, installationId: installation.id, sessionId: report.sessionId },
        report,
      ),
    );
  }

  grant(
    installation: ServerInstallation,
    input: { sessionId: string; generation: number; lockDigest: string },
    releaseId: string,
  ) {
    return this.context.runAs(installation.tenantId, undefined, async () => {
      const release = await this.runtime.artifact(
        { serverId: installation.serverId, installationId: installation.id, sessionId: input.sessionId },
        input.generation,
        input.lockDigest,
        releaseId,
      );
      try {
        const url = await this.s3.presignPrivateGetUrl(release.artifactKey, 60);
        return { url, expiresInSeconds: 60, size: release.artifactSize, release: release.releaseEnvelope };
      } catch {
        throw new ServiceUnavailableException("Private extension artifact storage is unavailable");
      }
    });
  }
}
