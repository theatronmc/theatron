import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Public } from "engine/modules/identity";
import { InstallationEnrollmentService } from "engine/modules/gateway/services/installation-enrollment.service.ts";
import { EnrollInstallationDto } from "engine/modules/gateway/dtos/enroll-installation.dto.ts";

@ApiTags("Minecraft")
@Public()
@Controller("api/mc/installations")
export class InstallationEnrollmentController {
  constructor(private readonly enrollment: InstallationEnrollmentService) {}

  @Post("enroll")
  @HttpCode(HttpStatus.CREATED)
  @Throttle({
    short: { limit: 10, ttl: 60_000 },
    medium: { limit: 10, ttl: 60_000 },
    long: { limit: 40, ttl: 3_600_000 },
  })
  @ApiOperation({
    summary: "Consume a one-time enrollment token and create a server installation identity",
  })
  @ApiResponse({ status: 201, description: "Installation identity enrolled." })
  @ApiResponse({ status: 400, description: "Invalid public key material." })
  @ApiResponse({ status: 401, description: "Invalid, expired or consumed enrollment token." })
  enroll(@Body() dto: EnrollInstallationDto) {
    return this.enrollment.enroll(dto);
  }
}
