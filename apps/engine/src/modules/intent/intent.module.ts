import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CoreModule } from "engine/modules/core";
import { TenancyModule } from "engine/modules/tenancy";
import { GatewayModule } from "engine/modules/gateway";
import { Intent } from "./database/entities/intent.entity.ts";
import { IntentRepository } from "./database/repositories/intent.repository.ts";
import { IntentService } from "./services/intent.service.ts";
import { IntentController } from "./controllers/intent.controller.ts";
import { IntentSettleListener } from "./listeners/intent-settle.listener.ts";
import { IntentPreflightRegistry } from "./services/intent-preflight.registry.ts";

@Module({
  imports: [TypeOrmModule.forFeature([Intent]), TenancyModule, CoreModule, GatewayModule],
  controllers: [IntentController],
  providers: [IntentRepository, IntentService, IntentSettleListener, IntentPreflightRegistry],
  exports: [IntentService, IntentPreflightRegistry],
})
export class IntentModule {}
