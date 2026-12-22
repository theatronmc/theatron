import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { TenantAdminGuard, TenantGuard } from "engine/modules/tenancy";
import { IntentService } from "engine/modules/intent/services/intent.service.ts";
import type { IntentStatus } from "engine/modules/intent/database/entities/intent.entity.ts";
import { CreateIntentDto } from "engine/modules/intent/dtos/create-intent.dto.ts";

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
