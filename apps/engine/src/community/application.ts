import { instanceId, launcherInstance } from "../shared/launcher-instance.ts";
import { Module, type DynamicModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ScheduleModule } from "@nestjs/schedule";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { LoggerModule } from "nestjs-pino";
import { CommunityPolicyModule } from "../COMMUNITY_POLICY_MODULE/community-policy.module.ts";
import { AllExceptionsFilter } from "../shared/all-exceptions.filter.ts";
import { workspaceModules } from "../shared/registered-modules.ts";
import { communityOrm } from "./orm.ts";
import type { InstallationTrust } from "./trust.ts";
import { reportingOff } from "./reporting/environment.ts";
import { LocalServicesModule } from "./local-services.module.ts";
import { StoreInstallModule } from "./store/store-install.module.ts";
import type { StoreSource } from "../STORE_MODULE/ports/store-source.ts";
import type { StoreClient } from "../STORE_MODULE/ports/store-client.ts";

@Module({})
export class CommunityApplication {
  static forRoot({
    url,
    panelOrigin,
    trust,
    apiOrigin,
    store,
    storeClient,
  }: {
    url: string;
    panelOrigin: string;
    trust: InstallationTrust;
    apiOrigin?: string;
    store?: StoreSource;
    /** The remote store's link client; a workspace can link only when it is set. */
    storeClient?: StoreClient;
  }): DynamicModule {
    return {
      module: CommunityApplication,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              launcher: apiOrigin
                ? launcherInstance({ apiOrigin, panelOrigin, rootFingerprint: trust.rootFingerprint })
                : null,
              community: {
                operatorId: process.env.COMMUNITY_OPERATOR_ID,
                reportingOff: reportingOff(process.env),
              },
              packOrigin: process.env.RESOURCE_PACK_S3_PUBLIC_URL_BASE
                ? new URL(process.env.RESOURCE_PACK_S3_PUBLIC_URL_BASE).origin
                : null,
              cors: { allowedHosts: [panelOrigin] },
              auth: {
                appUrl: panelOrigin,
                issuer: trust.issuer,
                audience: panelOrigin,
                requireEmailVerification: true,
              },
            }),
          ],
        }),
        LoggerModule.forRoot({
          pinoHttp: {
            level: process.env.LOG_LEVEL || "info",
            redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie"],
          },
        }),
        ThrottlerModule.forRoot([
          { name: "short", ttl: 1000, limit: 30 },
          { name: "medium", ttl: 10_000, limit: 200 },
          { name: "long", ttl: 60_000, limit: 1000 },
        ]),
        ScheduleModule.forRoot(),
        EventEmitterModule.forRoot(),
        communityOrm(url),
        CommunityPolicyModule,
        // Studio's origin is the only address a store returns a browser to.
        LocalServicesModule.withTrust(trust, store, {
          instance: { origin: panelOrigin, instanceId: instanceId(trust.rootFingerprint) },
          client: storeClient,
        }),
        ...workspaceModules,
        StoreInstallModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    };
  }
}
