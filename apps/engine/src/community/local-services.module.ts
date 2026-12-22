import { DesktopController } from "./desktop/desktop.controller.ts";
import { DesktopGrants } from "./desktop/desktop-grants.ts";
import { ReportingService } from "./reporting/reporting.service.ts";
import { SettingsRepository } from "./reporting/settings.repository.ts";
import { ReportController } from "./reporting/report.controller.ts";
import { ReportRepository } from "./reporting/report.repository.ts";
import { PendingMember } from "../TENANCY_MODULE/ports/pending-member.ts";
import { MembershipsController } from "./memberships.controller.ts";
import { InvitationsController } from "./invitations.controller.ts";
import { InvitationsRepository } from "./invitations.repository.ts";
import { CaptchaCheck } from "../IDENTITY_MODULE/ports/captcha.ts";
import { Global, Module, type DynamicModule } from "@nestjs/common";
import { AccountEvents, LinkedAccounts } from "../IDENTITY_MODULE/ports/account-data.ts";
import { PolicyHistory } from "../IDENTITY_MODULE/ports/policy-history.ts";
import { OfficialCopySource } from "../AUTHORING_MODULE/ports/official-copy-source.ts";
import { DeploymentTrust } from "../GATEWAY_MODULE/ports/deployment-trust.ts";
import { NO_STORE, StoreSource } from "../STORE_MODULE/ports/store-source.ts";
import { StoreClient } from "../STORE_MODULE/ports/store-client.ts";
import { StoreLinkController } from "./store/store-link.controller.ts";
import { StoreCheckoutController } from "./store/store-checkout.controller.ts";
import { StoreCheckoutService } from "./store/store-checkout.service.ts";
import { StoreLinkRepository } from "./store/store-link.repository.ts";
import { StoreLinkInstance, StoreLinkService } from "./store/store-link.service.ts";
import { LinkSecrets } from "./store/link-secrets.ts";
import { StoreInstallRepository } from "./store/store-install.repository.ts";
import { StoreItemVersionRepository } from "./store/store-item-version.repository.ts";

const emptyHistory = {
  async findAllForUser() {
    return [];
  },
  async deleteAllForUser() {},
} satisfies LinkedAccounts & AccountEvents;

@Global()
@Module({
  controllers: [
    DesktopController,
    MembershipsController,
    InvitationsController,
    ReportController,
    StoreLinkController,
    StoreCheckoutController,
  ],
  providers: [
    DesktopGrants,
    StoreLinkRepository,
    StoreLinkService,
    StoreCheckoutService,
    StoreInstallRepository,
    StoreItemVersionRepository,
    // Community requires the JWT key file; the link's sealing key is derived from it.
    { provide: LinkSecrets, useFactory: () => LinkSecrets.fromPrivateKeyFile(process.env.JWT_PRIVATE_KEY_FILE!) },
    InvitationsRepository,
    ReportRepository,
    ReportingService,
    SettingsRepository,
    { provide: PendingMember, useExisting: InvitationsRepository },
    {
      provide: CaptchaCheck,
      useValue: {
        active: false,
        async verify() {
          return { kind: "unavailable" };
        },
      } satisfies CaptchaCheck,
    },
    { provide: LinkedAccounts, useValue: emptyHistory },
    { provide: AccountEvents, useValue: emptyHistory },
    {
      provide: PolicyHistory,
      useValue: {
        async forUser() {
          return [];
        },
      } satisfies PolicyHistory,
    },
    // An official copy is pinned to the item version its store install recorded.
    { provide: OfficialCopySource, useExisting: StoreItemVersionRepository },
  ],
  exports: [
    PendingMember,
    CaptchaCheck,
    LinkedAccounts,
    AccountEvents,
    PolicyHistory,
    OfficialCopySource,
    StoreLinkService,
    StoreInstallRepository,
    StoreItemVersionRepository,
  ],
})
export class LocalServicesModule {
  /**
   * `link.client` is bound only when the store is remote: a workspace links to it. Without one, the
   * link reads as unavailable.
   */
  static withTrust(
    trust: DeploymentTrust,
    store: StoreSource = NO_STORE,
    link: { instance: StoreLinkInstance; client?: StoreClient },
  ): DynamicModule {
    return {
      module: LocalServicesModule,
      providers: [
        { provide: DeploymentTrust, useValue: trust },
        { provide: StoreSource, useValue: store },
        { provide: StoreLinkInstance, useValue: link.instance },
        ...(link.client ? [{ provide: StoreClient, useValue: link.client }] : []),
      ],
      exports: [DeploymentTrust, StoreSource, ...(link.client ? [StoreClient] : [])],
    };
  }
}
