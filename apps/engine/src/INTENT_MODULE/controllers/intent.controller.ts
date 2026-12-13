import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { TenantGuard } from "../../TENANCY_MODULE/guards/tenant.guard.ts";
import { TenantAdminGuard } from "../../TENANCY_MODULE/guards/tenant-admin.guard.ts";
import { IntentService } from "../services/intent.service.ts";
import type { IntentStatus } from "../database/entities/intent.entity.ts";
import { CreateIntentDto } from "../dtos/create-intent.dto.ts";

/**
 * `POST /api/tenants/intents` — dispatch a typed, audited moderation action (ADR-0011 / 0033).
 *
 * ## Guards
 *
 * `TenantGuard` at the class (a resolved tenant frame is required) and `TenantAdminGuard` on the
 * write (tenant `ADMIN` or better — a MEMBER may see the world but not moderate it), exactly as
 * `RegionDeployController` gates its deploy verbs. Authz is role-based for v1; the per-actor
 * `capability_grants` matrix is deferred to B1 (ADR-0033).
 *
 * ## Its own base, not a sub-route of `servers/:id`
 *
 * Like `RegionDeployController`, it lives under its OWN base rather than `api/tenants/servers/:id`:
 * dispatching goes through `DISPATCH_BUS`, which only GATEWAY holds, and the server id travels in
 * the body so the ownership seam (404 on a foreign id) stays a service concern, not a route shape.
 */
@ApiTags("Intents")
@Controller("api/tenants/intents")
@UseGuards(TenantGuard)
export class IntentController {
  constructor(private readonly intents: IntentService) {}

  @Post()
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Dispatch a typed, audited moderation intent to a server in game" })
  create(@Body() dto: CreateIntentDto): Promise<{ id: string; status: IntentStatus }> {
    return this.intents.create(dto);
  }

  @Get(":intentId")
  @UseGuards(TenantAdminGuard)
  @ApiOperation({ summary: "Read the terminal outcome of an audited control intent" })
  get(@Param("intentId", new ParseUUIDPipe()) intentId: string) {
    return this.intents.getResult(intentId);
  }
}
