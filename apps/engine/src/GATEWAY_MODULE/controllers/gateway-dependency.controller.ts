import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { IsString, Matches, MaxLength } from "class-validator";
import { DEPENDENCY_KEY_PREFIX, MODULE_KEY_PREFIX } from "@apeyron-engineering/shared-types";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { Public } from "../../IDENTITY_MODULE/decorators/public.decorator.ts";
import { InstallationProofGuard } from "../guards/installation-proof.guard.ts";
import { DEPENDENCY_URL_TTL_SECONDS } from "../gateway.constants.ts";

/**
 * The one query param: the S3 key of a private dependency artifact. It MUST sit under the
 * dependency prefix ({@link DEPENDENCY_KEY_PREFIX}) — the `@Matches` rejects anything else in the
 * ValidationPipe with a `400`, BEFORE the handler runs, so a caller (even one holding a valid
 * server token) can never presign an arbitrary object. `..` is refused too: an S3 key is opaque
 * (no filesystem traversal), but a key containing it is never one the catalog minted, so treating
 * it as invalid keeps the surface honest.
 */
export class DependencyDownloadUrlQueryDto {
  @IsString()
  @MaxLength(512)
  @Matches(new RegExp(`^(?:${DEPENDENCY_KEY_PREFIX}|${MODULE_KEY_PREFIX})(?!.*\\.\\.)[\\w./-]+$`), {
    message: `key must be an object under "${DEPENDENCY_KEY_PREFIX}" or "${MODULE_KEY_PREFIX}"`,
  })
  key: string;
}

/**
 * The private dependency mirror's access seam (sprint 20, §2, ADR-0037 amendment).
 *
 * A linked server presents its installation-bound token plus PoP headers
 * ({@link InstallationProofGuard}) and gets back a short-lived presigned GET URL for one
 * dependency key — it then downloads the bytes DIRECTLY from S3. The engine never streams the
 * artifact, so it stays stateless and carries no artifact bandwidth (invariant #7). `@Public()`
 * bypasses the global user-auth guards; `InstallationProofGuard` is the actual authorization.
 *
 * NOT under `/api/tenants`: this is installation-proof-authed, not browser tenant-scoped, so the
 * isolation fence does not apply — the guard's proof check is the whole gate. (Proven in E2E: a
 * valid proof presigns, a bad/absent proof is 401, a key outside the prefix is 400.)
 */
@Controller("api/gateway/dependencies")
export class GatewayDependencyController {
  constructor(private readonly s3: S3Service) {}

  @Get("download-url")
  @Public()
  @UseGuards(InstallationProofGuard)
  async downloadUrl(
    @Query() query: DependencyDownloadUrlQueryDto,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const url = await this.s3.presignGetUrl(query.key, DEPENDENCY_URL_TTL_SECONDS);
    return { url, expiresInSeconds: DEPENDENCY_URL_TTL_SECONDS };
  }
}
