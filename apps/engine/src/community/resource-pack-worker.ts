import "reflect-metadata";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { LoggerModule } from "nestjs-pino";
import { S3Module } from "../S3_MODULE/s3.module.ts";
import { resourcePackWorkerProviders } from "../resource-pack-worker.providers.ts";
import { startResourcePackWorker } from "../start-resource-pack-worker.ts";
import { communityOrm } from "./orm.ts";
import { workerDatabaseUrl } from "./pack-environment.ts";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    LoggerModule.forRoot({ pinoHttp: { level: process.env.LOG_LEVEL || "info" } }),
    EventEmitterModule.forRoot(),
    communityOrm(workerDatabaseUrl(process.env)),
    S3Module,
  ],
  providers: resourcePackWorkerProviders,
})
class CommunityWorkerModule {}

await startResourcePackWorker(CommunityWorkerModule);
