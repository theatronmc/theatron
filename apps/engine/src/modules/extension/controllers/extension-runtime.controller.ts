import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { Public } from "engine/modules/identity";
import { InstallationProofGuard, provenInstallation, type InstallationProofRequest } from "engine/modules/gateway";
import { ExtensionRuntimeService } from "engine/modules/extension/services/extension-runtime.service.ts";
import { parseLocalExtensionSync } from "engine/modules/extension/dtos/local-extension.schema.ts";
import {
  parseObservation,
  parseRuntimeInput,
  runtimeArtifactQuery,
  runtimeSessionQuery,
} from "engine/modules/extension/dtos/runtime-extension.schema.ts";

@Controller("api/gateway/extensions")
@Public()
@UseGuards(InstallationProofGuard)
export class ExtensionRuntimeController {
  constructor(private readonly runtime: ExtensionRuntimeService) {}
  @Get("desired")
  desired(@Req() req: InstallationProofRequest, @Query() query: unknown) {
    return this.runtime.desired(provenInstallation(req), parseRuntimeInput(runtimeSessionQuery, query).sessionId);
  }
  @Get("distribution")
  distribution(@Req() req: InstallationProofRequest, @Query() query: unknown) {
    return this.runtime.distribution(provenInstallation(req), parseRuntimeInput(runtimeArtifactQuery, query));
  }
  @Get("artifacts/:releaseId")
  artifact(
    @Req() req: InstallationProofRequest,
    @Param("releaseId", ParseUUIDPipe) releaseId: string,
    @Query() query: unknown,
  ) {
    return this.runtime.grant(provenInstallation(req), parseRuntimeInput(runtimeArtifactQuery, query), releaseId);
  }
  @Post("local")
  @HttpCode(200)
  local(@Req() req: InstallationProofRequest, @Body() body: unknown) {
    return this.runtime.reportLocal(provenInstallation(req), parseLocalExtensionSync(body));
  }
  @Post("observations")
  @HttpCode(200)
  observe(@Req() req: InstallationProofRequest, @Body() body: unknown) {
    return this.runtime.report(provenInstallation(req), parseObservation(body));
  }
}
