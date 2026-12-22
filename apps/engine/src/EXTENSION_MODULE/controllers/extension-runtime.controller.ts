import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { Public } from "../../IDENTITY_MODULE/decorators/public.decorator.ts";
import {
  InstallationProofGuard,
  type InstallationProofRequest,
} from "../../GATEWAY_MODULE/guards/installation-proof.guard.ts";
import { ExtensionRuntimeService } from "../services/extension-runtime.service.ts";
import { parseLocalExtensionSync } from "../dtos/local-extension.schema.ts";
import {
  parseObservation,
  parseRuntimeInput,
  runtimeArtifactQuery,
  runtimeSessionQuery,
} from "../dtos/runtime-extension.schema.ts";

@Controller("api/gateway/extensions")
@Public()
@UseGuards(InstallationProofGuard)
export class ExtensionRuntimeController {
  constructor(private readonly runtime: ExtensionRuntimeService) {}
  @Get("desired")
  desired(@Req() req: InstallationProofRequest, @Query() query: unknown) {
    return this.runtime.desired(req.serverInstallation!, parseRuntimeInput(runtimeSessionQuery, query).sessionId);
  }
  @Get("distribution")
  distribution(@Req() req: InstallationProofRequest, @Query() query: unknown) {
    return this.runtime.distribution(req.serverInstallation!, parseRuntimeInput(runtimeArtifactQuery, query));
  }
  @Get("artifacts/:releaseId")
  artifact(
    @Req() req: InstallationProofRequest,
    @Param("releaseId", ParseUUIDPipe) releaseId: string,
    @Query() query: unknown,
  ) {
    return this.runtime.grant(req.serverInstallation!, parseRuntimeInput(runtimeArtifactQuery, query), releaseId);
  }
  @Post("local")
  @HttpCode(200)
  local(@Req() req: InstallationProofRequest, @Body() body: unknown) {
    return this.runtime.reportLocal(req.serverInstallation!, parseLocalExtensionSync(body));
  }
  @Post("observations")
  @HttpCode(200)
  observe(@Req() req: InstallationProofRequest, @Body() body: unknown) {
    return this.runtime.report(req.serverInstallation!, parseObservation(body));
  }
}
