import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Logger } from "nestjs-pino";
import { configureApp } from "../bootstrap.ts";
import { CommunityApplication } from "./application.ts";
import { communityEnvironment } from "./environment.ts";
import { installationTrust } from "./trust.ts";
import { migrateCommunity } from "./database.ts";
import { HttpStoreSource } from "../STORE_MODULE/http-store-source.ts";
import { HttpStoreClient } from "../STORE_MODULE/http-store-client.ts";

const env = communityEnvironment(process.env);
process.env.NODE_ENV = env.NODE_ENV;
const trust = await installationTrust(env.COMMUNITY_TRUST_DIR);
await migrateCommunity(env.COMMUNITY_DATABASE_URI);
const app = await NestFactory.create<NestExpressApplication>(
  CommunityApplication.forRoot({
    url: env.COMMUNITY_DATABASE_URI,
    panelOrigin: env.COMMUNITY_PANEL_ORIGIN,
    trust,
    apiOrigin: env.COMMUNITY_ENGINE_ORIGIN,
    // Unset: no store. Set: the engine calls it only when someone opens the store.
    store: env.COMMUNITY_STORE_URL ? new HttpStoreSource(env.COMMUNITY_STORE_URL) : undefined,
    storeClient: env.COMMUNITY_STORE_URL ? new HttpStoreClient(env.COMMUNITY_STORE_URL) : undefined,
  }),
  { rawBody: true, bufferLogs: true },
);
app.useLogger(app.get(Logger));
configureApp(app, app.get(ConfigService), { isProd: env.NODE_ENV === "production" });
app.enableShutdownHooks();
if (env.NODE_ENV === "development") await app.listen(env.PORT, "127.0.0.1");
else await app.listen(env.PORT);
