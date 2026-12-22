import { Controller, HttpCode, HttpStatus, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { Public } from "engine/modules/identity";
import { ServerTokenRenewalService } from "engine/modules/gateway/services/server-token-renewal.service.ts";

@ApiTags("Minecraft")
@Public()
@Controller("api/mc/installations")
export class ServerTokenRenewalController {
  constructor(private readonly renewal: ServerTokenRenewalService) {}

  @Post("server-token")
  @HttpCode(HttpStatus.OK)
  @Throttle({
    short: { limit: 10, ttl: 60_000 },
    medium: { limit: 10, ttl: 60_000 },
    long: { limit: 60, ttl: 3_600_000 },
  })
  @ApiOperation({
    summary: "Renew this installation's server token using proof-of-possession",
  })
  @ApiResponse({ status: 200, description: "A fresh server token." })
  @ApiResponse({ status: 401, description: "Renewal refused; link this server from Studio." })
  renew(@Req() request: Request & { rawBody?: Buffer }) {
    return this.renewal.renew({
      headers: request.headers,
      method: request.method,
      path: request.originalUrl,
      rawBody: request.rawBody,
    });
  }
}
