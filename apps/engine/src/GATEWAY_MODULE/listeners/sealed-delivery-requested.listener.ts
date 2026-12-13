import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import {
  RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED,
  type RuntimeDeploymentDeliveryRequestedEvent,
} from "../../AUTHORING_MODULE/events/runtime-publication.events.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { PluginReleaseService } from "../../CORE_MODULE/services/plugin-release.service.ts";
import { ServerInstallationRepository } from "../database/repositories/server-installation.repository.ts";
import { SealedDeploymentDeliveryRepository } from "../database/repositories/sealed-deployment-delivery.repository.ts";
import { SealedDeploymentEnvelopeService } from "../services/sealed-deployment-envelope.service.ts";
import { DeploymentAvailableNoticeService } from "../services/deployment-available-notice.service.ts";
import { DeploymentAckService } from "../services/deployment-ack.service.ts";
import { ServerModulePlanRequirementsService } from "../services/server-module-plan-requirements.service.ts";
import {
  DISPATCH_BUS,
  SESSION_REGISTRY,
  type DispatchBus,
  type SessionRegistry,
} from "../ports/session-registry.port.ts";
import { gatewayFrame } from "../gateway.constants.ts";

@Injectable()
export class SealedDeliveryRequestedListener {
  private readonly logger = new Logger(SealedDeliveryRequestedListener.name);

  constructor(
    private readonly ctx: TenantContextService,
    private readonly installations: ServerInstallationRepository,
    private readonly sealedDeliveries: SealedDeploymentDeliveryRepository,
    private readonly envelopeService: SealedDeploymentEnvelopeService,
    private readonly notices: DeploymentAvailableNoticeService,
    private readonly deploymentAcks: DeploymentAckService,
    private readonly pluginReleases: PluginReleaseService,
    private readonly modulePlanRequirements: ServerModulePlanRequirementsService,
    @Inject(SESSION_REGISTRY) private readonly registry: SessionRegistry,
    @Inject(DISPATCH_BUS) private readonly bus: DispatchBus,
  ) {}

  @OnEvent(RUNTIME_DEPLOYMENT_DELIVERY_REQUESTED)
  async onDeliveryRequested(event: RuntimeDeploymentDeliveryRequestedEvent): Promise<void> {
    try {
      await this.ctx.runAs(event.tenantId, undefined, async () => {
        const installation = await this.installations.activeForServer(event.serverId);
        const sealedDelivery = await this.sealedDeliveries.recordRequested({
          serverId: event.serverId,
          deploymentDeliveryId: event.deliveryId,
          acquiredDeploymentId: event.acquiredDeploymentId,
          runtimeSnapshotContentHash: event.runtimeSnapshotContentHash,
          installationId: installation?.id ?? null,
        });
        if (!installation) return;
        const ready = await this.envelopeService.sealRuntimeSnapshot(sealedDelivery, installation);
        if (ready.sealStatus !== "ready") return;
        const session = await this.registry.get(event.serverId);
        if (!session?.minecraftVersion) {
          // Normally this resolves false because no socket is registered. Keeping the best-effort
          // dispatch preserves the bus contract for a session that disappeared between lookup and
          // publish; without a live handshake there is no runtime version with which to plan.
          await this.bus.publish(
            event.serverId,
            gatewayFrame("deployment.available", this.notices.fromDelivery(ready)),
          );
          return;
        }
        if (session.localDevelopment) {
          await this.bus.publish(
            event.serverId,
            gatewayFrame("deployment.available", this.notices.fromDelivery(ready)),
          );
          return;
        }
        // A live delivery is one coordinated notice: the plugin reconciles this exact plan and
        // invokes deployment activation only from the successful provisioning callback. Resolver
        // failure is caught by the outer block and therefore sends neither plan nor deployment.
        const moduleRequirements = await this.modulePlanRequirements.forServer(
          event.tenantId,
          event.serverId,
        );
        const moduleNotice = await this.pluginReleases.resolveLinkPayload({
          minecraftVersion: session.minecraftVersion,
          installedPluginVersion: session.pluginVersion,
          installedTarget: session.pluginTarget,
          protocol: GATEWAY_PROTOCOL_VERSION,
          ...moduleRequirements,
        });
        if (moduleNotice.modulePlan?.state !== "ready") {
          if (moduleNotice.modulePlan?.state === "conflict") {
            await this.bus.publish(
              event.serverId,
              gatewayFrame("deployment.available", moduleNotice),
            );
          }
          const failure = modulePlanFailure(moduleNotice, session.minecraftVersion);
          await this.deploymentAcks.acknowledge(
            {
              id: installation.id,
              tenantId: event.tenantId,
              serverId: event.serverId,
            },
            "failed",
            {
              deliveryId: event.deliveryId,
              runtimeSnapshotContentHash: event.runtimeSnapshotContentHash,
              reasonCode: failure.code,
              message: failure.message,
            },
          );
          return;
        }
        await this.bus.publish(
          event.serverId,
          gatewayFrame("deployment.available", {
            ...this.notices.fromDelivery(ready),
            ...moduleNotice,
          }),
        );
      });
    } catch (error) {
      this.logger.error(
        `Recording sealed delivery ${event.deliveryId} failed: ${(error as Error).message}`,
      );
    }
  }
}

function modulePlanFailure(
  notice: Awaited<ReturnType<PluginReleaseService["resolveLinkPayload"]>>,
  minecraftVersion: string,
): { code: string; message: string } {
  if (notice.modulePlan?.state === "conflict") {
    return {
      code: notice.modulePlan.code,
      message: notice.modulePlan.message,
    };
  }
  return {
    code: "module-plan-unavailable",
    message: `No certified release contains the module plan for Paper ${minecraftVersion}.`,
  };
}
