import {
  BedrockPlanService,
  mergeRuntimeContracts,
  runtimePublicationContracts,
  ServerModuleRequirementsRegistry,
} from "engine/modules/core";
import { Injectable } from "@nestjs/common";
import { EXTENSION_GRAPH_RUNTIME_CAPABILITY } from "@apeyron-engineering/shared-types";
import { AcquiredDeployments, DEPLOYMENT_DELIVERY_STATUS } from "engine/modules/authoring";
import { TenantContextService } from "engine/modules/tenancy";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

/** Capability roots from the running deployment plus its not-yet-acknowledged replacement. */
@Injectable()
export class ServerModulePlanRequirementsService {
  constructor(
    private readonly ctx: TenantContextService,
    private readonly contributions: ServerModuleRequirementsRegistry,
    private readonly acquisitions: AcquiredDeployments,
    private readonly bedrockPlans: BedrockPlanService,
  ) {}

  forServer(tenantId: string, serverId: string) {
    return this.ctx.runAs(tenantId, undefined, async () => {
      const active = await this.acquisitions.findLatestByDeliveryStatuses(serverId, [
        DEPLOYMENT_DELIVERY_STATUS.APPLIED,
      ]);
      const next = await this.acquisitions.findLatestByDeliveryStatuses(
        serverId,
        [
          DEPLOYMENT_DELIVERY_STATUS.PENDING,
          DEPLOYMENT_DELIVERY_STATUS.DELIVERING,
          DEPLOYMENT_DELIVERY_STATUS.STAGED,
          DEPLOYMENT_DELIVERY_STATUS.DELIVERED,
        ],
        active?.id,
      );
      const capabilities = (deployment: typeof active): string[] =>
        deployment
          ? [
              ...(deployment.runtimeSnapshot.manifest.requiredCapabilities ?? []),
              ...deployment.runtimeSnapshot.manifest.resources.flatMap(
                (resource) => resource.requiredCapabilities ?? [],
              ),
            ]
          : [];
      // Keep the active deployment's roots while a replacement is pending. This is
      // the single module-plan authority for both Sprint 96 and Quest completion roots.
      // Graph execution belongs to the kernel, whose authenticated session is checked by
      // publication preflight. Extension module contracts remain exact provider requirements.
      return {
        requiredCapabilities: [...new Set([...capabilities(active), ...capabilities(next)])]
          .filter((capability) => capability !== EXTENSION_GRAPH_RUNTIME_CAPABILITY)
          .sort(compareCodeUnits),
        requiredExtensionContracts: mergeRuntimeContracts(
          runtimePublicationContracts(active?.runtimeSnapshot.manifest.resources ?? []),
          runtimePublicationContracts(next?.runtimeSnapshot.manifest.resources ?? []),
          await this.contributions.extensionContracts(serverId),
        ),
        // A Server Setting, not a deployment root, but an input of the same plan (ADR-0147 §3):
        // riding here puts it on every path that resolves a live server's plan.
        bedrock: await this.bedrockPlans.serverInput(serverId),
      };
    });
  }
}
