import { BadRequestException, Body, Controller, Get, Header, Put, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { OperatorGuard } from "./operator.guard.ts";
import { ReportingService } from "./reporting.service.ts";

const choiceSchema = z.object({ enabled: z.boolean() }).strict();

@Controller("community/reporting")
@UseGuards(OperatorGuard)
export class ReportController {
  constructor(private readonly reporting: ReportingService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  status() {
    return this.reporting.status();
  }

  @Put()
  @Header("Cache-Control", "no-store")
  change(@Body() body: unknown) {
    const choice = choiceSchema.safeParse(body);
    if (!choice.success) throw new BadRequestException("Expected a boolean reporting preference");
    return this.reporting.change(choice.data.enabled);
  }

  @Get("preview")
  @Header("Cache-Control", "no-store")
  @Header("Content-Type", "application/json")
  preview() {
    return this.reporting.preview();
  }
}
