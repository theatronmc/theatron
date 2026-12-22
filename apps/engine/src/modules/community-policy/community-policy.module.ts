import { Global, Module } from "@nestjs/common";
import { CATALOG_ACCESS } from "engine/modules/authoring";
import { USAGE_POLICY } from "engine/modules/tenancy";
import { LocalCatalogAccess } from "./local-catalog-access.ts";
import { LocalUsagePolicy } from "./local-usage.policy.ts";
import { communityPolicySettings } from "engine/shared/environment/community.ts";

export const LOCAL_POLICY_ENV = Symbol("LOCAL_POLICY_ENV");

@Global()
@Module({
  providers: [
    { provide: LOCAL_POLICY_ENV, useFactory: communityPolicySettings },
    {
      provide: USAGE_POLICY,
      inject: [LOCAL_POLICY_ENV],
      useFactory: (env: Record<string, string | undefined>) => new LocalUsagePolicy(env),
    },
    { provide: CATALOG_ACCESS, useClass: LocalCatalogAccess },
  ],
  exports: [USAGE_POLICY, CATALOG_ACCESS],
})
export class CommunityPolicyModule {}
