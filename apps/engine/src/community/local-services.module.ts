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

const emptyHistory = {
  async findAllForUser() { return []; },
  async deleteAllForUser() {},
} satisfies LinkedAccounts & AccountEvents;

@Global()
@Module({
  controllers: [DesktopController, MembershipsController, InvitationsController, ReportController],
  providers: [
    DesktopGrants,
    InvitationsRepository,
    ReportRepository,
    ReportingService,
    SettingsRepository,
    { provide: PendingMember, useExisting: InvitationsRepository },
    {
      provide: CaptchaCheck,
      useValue: { active: false, async verify() { return { kind: "unavailable" }; } } satisfies CaptchaCheck,
    },
    { provide: LinkedAccounts, useValue: emptyHistory },
    { provide: AccountEvents, useValue: emptyHistory },
    { provide: PolicyHistory, useValue: { async forUser() { return []; } } satisfies PolicyHistory },
    {
      provide: OfficialCopySource,
      useValue: {
        async pinnedVersion() { return null; },
        async coverageByIds() { return new Map(); },
      } satisfies OfficialCopySource,
    },
  ],
  exports: [PendingMember, CaptchaCheck, LinkedAccounts, AccountEvents, PolicyHistory, OfficialCopySource],
})
export class LocalServicesModule {
  static withTrust(trust: DeploymentTrust, store: StoreSource = NO_STORE): DynamicModule {
    return {
      module: LocalServicesModule,
      providers: [
        { provide: DeploymentTrust, useValue: trust },
        { provide: StoreSource, useValue: store },
      ],
      exports: [DeploymentTrust, StoreSource],
    };
  }
}
