import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { Public } from "../../IDENTITY_MODULE/decorators/public.decorator.ts";
import {
  InstallationProofGuard,
  type InstallationProofRequest,
} from "../guards/installation-proof.guard.ts";
import { SealedDeploymentDownloadService } from "../services/sealed-deployment-download.service.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/;
const MAX_DEPLOYMENT_DOWNLOAD_BYTES = 16 * 1024 * 1024;
const MAX_RANGE_BYTES = 4 * 1024 * 1024;

/**
 * A plugin stages a deployment as one envelope request plus one request per asset, back to
 * back on the same handler. The per-client throttler (short tier 30/s, counted per handler)
 * cut staging off after 30 assets. Every request here carries a signed, single-use
 * installation proof, so the proof — not the per-IP limiter — is what bounds these routes.
 * The tiers are named: a bare `@SkipThrottle()` only skips a throttler called `default`.
 */
@SkipThrottle({ short: true, medium: true, long: true })
@Controller("api/mc/deployments")
export class DeploymentDownloadController {
  constructor(private readonly downloads: SealedDeploymentDownloadService) {}

  @Get(":deliveryId/envelope")
  @Public()
  @UseGuards(InstallationProofGuard)
  async runtimeEnvelope(
    @Param("deliveryId") deliveryId: string,
    @Req() request: InstallationProofRequest,
    @Res() response: Response,
  ): Promise<void> {
    assertUuid(deliveryId);
    const installation = requireInstallation(request);
    const bytes = await this.downloads.runtimeEnvelopeBytes(deliveryId, installation);
    sendRangeAwareJson(response, request, bytes);
  }

  @Get(":deliveryId/assets/:assetHash")
  @Public()
  @UseGuards(InstallationProofGuard)
  async assetEnvelope(
    @Param("deliveryId") deliveryId: string,
    @Param("assetHash") assetHash: string,
    @Req() request: InstallationProofRequest,
    @Res() response: Response,
  ): Promise<void> {
    assertUuid(deliveryId);
    if (!SHA256_RE.test(assetHash)) throw new BadRequestException("Invalid asset hash.");
    const installation = requireInstallation(request);
    const bytes = await this.downloads.assetEnvelopeBytes(deliveryId, assetHash, installation);
    sendRangeAwareJson(response, request, bytes);
  }
}

function assertUuid(value: string): void {
  if (!UUID_RE.test(value)) throw new BadRequestException("Invalid delivery.");
}

function requireInstallation(request: InstallationProofRequest) {
  if (!request.serverInstallation) throw new BadRequestException("Invalid installation.");
  return request.serverInstallation;
}

function sendRangeAwareJson(
  response: Response,
  request: Request,
  body: Buffer,
): void {
  const range = request.headers.range;
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Content-Type", "application/octet-stream");

  if (!range) {
    if (body.length > MAX_DEPLOYMENT_DOWNLOAD_BYTES) {
      throw new BadRequestException("Package too large: use a Range download.");
    }
    response.setHeader("Content-Length", String(body.length));
    response.status(200).send(body);
    return;
  }

  const parsed = parseRange(range, body.length);
  if (!parsed) {
    response.setHeader("Content-Range", `bytes */${body.length}`);
    response.status(416).json({ message: "Invalid range." });
    return;
  }

  if (parsed.end - parsed.start + 1 > MAX_RANGE_BYTES) {
    response.setHeader("Content-Range", `bytes */${body.length}`);
    response.status(416).json({ message: "Range troppo grande." });
    return;
  }

  const chunk = body.subarray(parsed.start, parsed.end + 1);
  response.setHeader("Content-Range", `bytes ${parsed.start}-${parsed.end}/${body.length}`);
  response.setHeader("Content-Length", String(chunk.length));
  response.status(206).send(chunk);
}

function parseRange(
  value: string | string[] | undefined,
  size: number,
): { start: number; end: number } | null {
  if (Array.isArray(value) || !value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(size - suffixLength, 0);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : size - 1;
  }

  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(end)
    || start < 0
    || end < start
    || start >= size
  ) return null;
  return { start, end: Math.min(end, size - 1) };
}
