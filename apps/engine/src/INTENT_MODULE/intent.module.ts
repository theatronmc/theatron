import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CoreModule } from "../CORE_MODULE/core.module.ts";
import { TenancyModule } from "../TENANCY_MODULE/tenancy.module.ts";
import { GatewayModule } from "../GATEWAY_MODULE/gateway.module.ts";
import { Intent } from "./database/entities/intent.entity.ts";
import { IntentRepository } from "./database/repositories/intent.repository.ts";
import { IntentService } from "./services/intent.service.ts";
import { IntentController } from "./controllers/intent.controller.ts";
import { IntentSettleListener } from "./listeners/intent-settle.listener.ts";
import { IntentPreflightRegistry } from "./services/intent-preflight.registry.ts";

/**
 * The typed, audited control plane (sprint 13, ADR-0011 / ADR-0033) — the append-only intents
 * ledger, the type-keyed dispatcher, and the ack/disconnect settle path.
 *
 * ## Why it is its own module and imports GATEWAY (not the reverse)
 *
 * Dispatching rides `DISPATCH_BUS` and online-ness is read from `SESSION_REGISTRY`, both of which
 * only GATEWAY holds — so INTENT imports GATEWAY (the edge `eslint.config.mjs` allows). GATEWAY
 * must NEVER import INTENT: a server's link exists whether or not a control plane listens, so the
 * settle path is wired by GATEWAY EMITTING events this module's `IntentSettleListener` consumes,
 * not by a call. CORE is imported for `ServerRepository` (the tenant-scoped ownership check);
 * TENANCY for the guards and `TenantContextService`.
 *
 * B1 EXTENDS this module (`capability_grants`, the `proposed → approved` lifecycle, the ops-AI as
 * the first agent proposer) rather than forking a second control path.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Intent]), TenancyModule, CoreModule, GatewayModule],
  controllers: [IntentController],
  providers: [IntentRepository, IntentService, IntentSettleListener, IntentPreflightRegistry],
  exports: [IntentService, IntentPreflightRegistry],
})
export class IntentModule {}
