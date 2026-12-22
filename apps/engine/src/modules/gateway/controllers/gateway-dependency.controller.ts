import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { IsString, Matches, MaxLength } from "class-validator";
import { DEPENDENCY_KEY_PREFIX, MODULE_KEY_PREFIX } from "@apeyron-engineering/shared-types";
import { S3Service } from "engine/modules/s3";
import { Public } from "engine/modules/identity";
import { InstallationProofGuard } from "engine/modules/gateway/guards/installation-proof.guard.ts";
import { DEPENDENCY_URL_TTL_SECONDS } from "engine/modules/gateway/gateway.constants.ts";

export class DependencyDownloadUrlQueryDto {
  @IsString()
  @MaxLength(512)
  @Matches(new RegExp(`^(?:${DEPENDENCY_KEY_PREFIX}|${MODULE_KEY_PREFIX})(?!.*\\.\\.)[\\w./-]+$`), {
    message: `key must be an object under "${DEPENDENCY_KEY_PREFIX}" or "${MODULE_KEY_PREFIX}"`,
  })
  key: string;
}

@Controller("api/gateway/dependencies")
export class GatewayDependencyController {
  constructor(private readonly s3: S3Service) {}

  @Get("download-url")
  @Public()
  @UseGuards(InstallationProofGuard)
  async downloadUrl(@Query() query: DependencyDownloadUrlQueryDto): Promise<{ url: string; expiresInSeconds: number }> {
    const url = await this.s3.presignGetUrl(query.key, DEPENDENCY_URL_TTL_SECONDS);
    return { url, expiresInSeconds: DEPENDENCY_URL_TTL_SECONDS };
  }
}
