import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Public } from "../../IDENTITY_MODULE/decorators/public.decorator.ts";
import {
  InstallationProofGuard,
  type InstallationProofRequest,
} from "../guards/installation-proof.guard.ts";

@ApiTags("Minecraft")
@Public()
@Controller("api/mc/installations")
export class InstallationCurrentController {
  @Get("current")
  @UseGuards(InstallationProofGuard)
  @ApiOperation({ summary: "Read the current installation identity using proof-of-possession" })
  @ApiResponse({ status: 200, description: "Current installation identity." })
  @ApiResponse({ status: 401, description: "Missing or invalid installation proof." })
  current(@Req() request: InstallationProofRequest) {
    const installation = request.serverInstallation!;
    return {
      installationId: installation.id,
      tenantId: installation.tenantId,
      serverId: installation.serverId,
      status: installation.status,
      proofKeyFingerprint: installation.proofKeyFingerprint,
      wrappingKeyFingerprint: installation.wrappingKeyFingerprint,
      createdAt: installation.createdAt.toISOString(),
    };
  }
}
