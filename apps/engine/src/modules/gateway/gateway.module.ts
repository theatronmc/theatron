import { DeploymentActivity } from "./ports/deployment-activity.ts";
import { RuntimeHostCapabilitiesService } from "./services/runtime-host-capabilities.service.ts";
import { Module } from "@nestjs/common";
import { makeCounterProvider } from "@willsoto/nestjs-prometheus";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CoreModule } from "engine/modules/core";
import { TenancyModule } from "engine/modules/tenancy";
import { AuthoringModule } from "engine/modules/authoring";

import { ServerLinkController } from "./controllers/server-link.controller.ts";
import { GatewayDependencyController } from "./controllers/gateway-dependency.controller.ts";
import { InstallationEnrollmentTokenController } from "./controllers/installation-enrollment-token.controller.ts";
import { InstallationEnrollmentController } from "./controllers/installation-enrollment.controller.ts";
import { InstallationCurrentController } from "./controllers/installation-current.controller.ts";
import { ServerTokenRenewalController } from "./controllers/server-token-renewal.controller.ts";
import { InstallationDiagnosticsController } from "./controllers/installation-diagnostics.controller.ts";
import { DeploymentDownloadController } from "./controllers/deployment-download.controller.ts";
import { ServerTokenService } from "./services/server-token.service.ts";
import { PluginUpdatePushListener } from "./listeners/plugin-update-push.listener.ts";
import { BedrockPlanPushListener } from "./listeners/bedrock-plan-push.listener.ts";
import { BedrockStatusListener } from "./listeners/bedrock-status.listener.ts";
import { ServerSession } from "./database/entities/server-session.entity.ts";
import { ServerSessionRepository } from "./database/repositories/server-session.repository.ts";
import { ServerSessions } from "./ports/server-sessions.ts";
import { InstallationEnrollmentToken } from "./database/entities/installation-enrollment-token.entity.ts";
import { InstallationEnrollmentTokenRepository } from "./database/repositories/installation-enrollment-token.repository.ts";
import { InstallationEnrollmentTokenService } from "./services/installation-enrollment-token.service.ts";
import { ServerInstallation } from "./database/entities/server-installation.entity.ts";
import { ServerInstallationRepository } from "./database/repositories/server-installation.repository.ts";
import { SealedDeploymentAsset } from "./database/entities/sealed-deployment-asset.entity.ts";
import { SealedDeploymentAssetRepository } from "./database/repositories/sealed-deployment-asset.repository.ts";
import { SealedDeploymentDelivery } from "./database/entities/sealed-deployment-delivery.entity.ts";
import { SealedDeploymentDeliveryRepository } from "./database/repositories/sealed-deployment-delivery.repository.ts";
import { InstallationEnrollmentService } from "./services/installation-enrollment.service.ts";
import { ServerTokenRenewalService } from "./services/server-token-renewal.service.ts";
import { InstallationDiagnosticsService } from "./services/installation-diagnostics.service.ts";
import { SealedDeploymentEnvelopeService } from "./services/sealed-deployment-envelope.service.ts";
import { SealedDeploymentDownloadService } from "./services/sealed-deployment-download.service.ts";
import { DeploymentAvailableNoticeService } from "./services/deployment-available-notice.service.ts";
import { DeploymentAckService } from "./services/deployment-ack.service.ts";
import { ServerModulePlanRequirementsService } from "./services/server-module-plan-requirements.service.ts";
import { InstallationProofNonce } from "./database/entities/installation-proof-nonce.entity.ts";
import { InstallationProofGuard } from "./guards/installation-proof.guard.ts";
import { InstallationProofService } from "./services/installation-proof.service.ts";
import { LinkSessionService } from "./services/link-session.service.ts";
import { ServerLinkService } from "./services/server-link.service.ts";
import { HeadProxyService } from "./services/head-proxy.service.ts";
import { LivePlayerService } from "./services/live-player.service.ts";
import { ServerDiagnosticsService } from "./services/server-diagnostics.service.ts";
import { LinkGatewayServer } from "./servers/link-gateway.server.ts";
import { ServerDeactivatedListener } from "./listeners/server-deactivated.listener.ts";
import { SealedDeliveryRequestedListener } from "./listeners/sealed-delivery-requested.listener.ts";
import { SealedDeliveryReconcilerService } from "./services/sealed-delivery-reconciler.service.ts";
import { WorldCatalogQueryListener } from "./listeners/world-catalog-query.listener.ts";
import { InMemoryDispatchBus, InMemorySessionRegistry } from "./adapters/in-memory-session-registry.adapter.ts";
import { DISPATCH_BUS, SESSION_REGISTRY } from "./ports/session-registry.port.ts";
import { ENROLLMENT_ATTEMPTS_METRIC } from "./gateway.constants.ts";

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ServerSession,
      InstallationEnrollmentToken,
      ServerInstallation,
      InstallationProofNonce,
      SealedDeploymentAsset,
      SealedDeploymentDelivery,
    ]),
    TenancyModule,
    CoreModule,
    AuthoringModule,
  ],
  controllers: [
    ServerLinkController,
    InstallationEnrollmentTokenController,
    InstallationEnrollmentController,
    InstallationCurrentController,
    ServerTokenRenewalController,
    InstallationDiagnosticsController,
    DeploymentDownloadController,
    GatewayDependencyController,
  ],
  providers: [
    RuntimeHostCapabilitiesService,
    ServerSessionRepository,
    { provide: ServerSessions, useExisting: ServerSessionRepository },
    InstallationEnrollmentTokenRepository,
    ServerInstallationRepository,
    SealedDeploymentAssetRepository,
    SealedDeploymentDeliveryRepository,
    LinkSessionService,
    ServerLinkService,
    HeadProxyService,
    LivePlayerService,
    ServerDiagnosticsService,
    LinkGatewayServer,
    ServerTokenService,
    InstallationProofGuard,
    InstallationProofService,
    ServerTokenRenewalService,
    InstallationEnrollmentTokenService,
    InstallationEnrollmentService,
    makeCounterProvider({
      name: ENROLLMENT_ATTEMPTS_METRIC,
      help: "Plugin enrollment attempts by outcome",
      labelNames: ["outcome"],
    }),
    InstallationDiagnosticsService,
    SealedDeploymentEnvelopeService,
    SealedDeploymentDownloadService,
    DeploymentAvailableNoticeService,
    DeploymentAckService,
    ServerModulePlanRequirementsService,
    ServerDeactivatedListener,
    SealedDeliveryRequestedListener,
    SealedDeliveryReconcilerService,
    WorldCatalogQueryListener,
    PluginUpdatePushListener,
    BedrockPlanPushListener,
    BedrockStatusListener,
    { provide: SESSION_REGISTRY, useClass: InMemorySessionRegistry },
    { provide: DISPATCH_BUS, useClass: InMemoryDispatchBus },
    { provide: DeploymentActivity, useExisting: SealedDeploymentDeliveryRepository },
  ],
  exports: [
    ServerModulePlanRequirementsService,
    InstallationProofGuard,
    InstallationProofService,
    ServerSessions,
    ServerLinkService,
    InstallationEnrollmentTokenService,
    ServerDiagnosticsService,
    SESSION_REGISTRY,
    DISPATCH_BUS,
    DeploymentActivity,
  ],
})
export class GatewayModule {}
