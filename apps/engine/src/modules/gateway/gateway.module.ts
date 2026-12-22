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

/**
 * The link between the engine and the servers running the Theatron plugin (sprint 01,
 * ADR-0010 / ADR-0018). See this folder's `README.md`.
 *
 * ## Why this is its own module and not part of MINECRAFT_MODULE
 *
 * `MINECRAFT_MODULE` is the PLAYER edge: a player in a game chat gets a browser session
 * for `/world`. This is the OPERATOR edge: a server proves it is one of ours and holds a
 * long-lived connection. They share a credential today only because sprint 01 is being
 * built in two steps — the pairing flow (ADR-0016) replaces that credential with one this
 * module mints itself, and then the import below goes away.
 *
 * That import is the one thing to watch: `MinecraftModule` is here for
 * `MinecraftTokenService` and nothing else. It points at the module being replaced, so it
 * is temporary by construction — if it ever grows a second reason, the split above has
 * stopped being true and something needs rethinking.
 *
 * ## Swapping in Redis
 *
 * The two `useClass` lines below are the whole change (ADR-0018). Nothing in
 * `LinkGatewayServer` names an adapter — it is injected `SESSION_REGISTRY` and
 * `DISPATCH_BUS` and cannot tell the difference. That is the difference between a port
 * and a "we'll refactor it later": the in-memory adapter is a deployment choice, not a
 * limitation baked into callers.
 */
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
    // The private dependency mirror's presigned-download seam, installation-proof-guarded.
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
    // Diagnostics Module reads (ADR-0129); exported for the MCP/Quentin tools.
    ServerDiagnosticsService,
    LinkGatewayServer,
    // The server-link credential: enrollment/migration mint it, PoP-guarded server routes verify it.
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
    // Drops a live link when CORE reports the server deactivated/removed (ADR-0035).
    ServerDeactivatedListener,
    // Creates the installation-bound sealed-delivery ledger when AUTHORING accepts a publish.
    SealedDeliveryRequestedListener,
    SealedDeliveryReconcilerService,
    WorldCatalogQueryListener,
    // Pushes plugin.update to eligible connected servers when a release is published (ADR-0039).
    PluginUpdatePushListener,
    // Bedrock Support (ADR-0147): the targeted plan push, and heartbeat status as Set evidence.
    BedrockPlanPushListener,
    BedrockStatusListener,
    { provide: SESSION_REGISTRY, useClass: InMemorySessionRegistry },
    { provide: DISPATCH_BUS, useClass: InMemoryDispatchBus },
    { provide: DeploymentActivity, useExisting: SealedDeploymentDeliveryRepository },
  ],
  // `ServerLinkService` is what the rest of the engine asks about link state — CORE's
  // server listing decorates its rows with it. `LinkGatewayServer` is deliberately NOT
  // exported: pushing to a plugin goes through `DISPATCH_BUS`, so no caller can acquire a
  // reference to one replica's sockets and quietly become single-instance.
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
