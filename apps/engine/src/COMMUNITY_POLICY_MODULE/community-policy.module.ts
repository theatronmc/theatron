import { Global, Module } from "@nestjs/common";
import { CATALOG_ACCESS } from "../AUTHORING_MODULE/ports/catalog-access.port.ts";
import { USAGE_POLICY } from "../TENANCY_MODULE/limits/tenant-limits.port.ts";
import { LocalCatalogAccess } from "./local-catalog-access.ts";
import { LocalUsagePolicy } from "./local-usage.policy.ts";

export const LOCAL_POLICY_ENV = Symbol("LOCAL_POLICY_ENV");

@Global()
@Module({
  providers: [
    { provide: LOCAL_POLICY_ENV, useFactory: () => process.env },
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
