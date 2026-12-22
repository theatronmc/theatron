import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import type { ServerJwtPayload } from "engine/modules/gateway/services/server-token.service.ts";
import type { ServerInstallation } from "engine/modules/gateway/database/entities/server-installation.entity.ts";
import {
  InstallationProofError,
  InstallationProofService,
} from "engine/modules/gateway/services/installation-proof.service.ts";

export interface InstallationProofRequest extends Request {
  serverToken?: ServerJwtPayload;
  serverInstallation?: ServerInstallation;
}

@Injectable()
export class InstallationProofGuard implements CanActivate {
  constructor(private readonly proof: InstallationProofService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<InstallationProofRequest & { rawBody?: Buffer }>();
    try {
      const verified = await this.proof.verify({
        headers: request.headers,
        method: request.method,
        path: request.originalUrl,
        rawBody: request.rawBody,
      });
      request.serverToken = verified.token;
      request.serverInstallation = verified.installation;
      return true;
    } catch (error) {
      if (error instanceof InstallationProofError) {
        throw new UnauthorizedException(error.message);
      }
      throw error;
    }
  }
}
