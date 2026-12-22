import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ServerService } from "engine/modules/core";
import { TenantContextService } from "engine/modules/tenancy";
import {
  InstallationProofError,
  InstallationProofService,
  type InstallationProofRequestInput,
} from "./installation-proof.service.ts";
import { ServerTokenService, SERVER_TOKEN_SECONDS } from "./server-token.service.ts";

export interface RenewedServerToken {
  serverToken: {
    token: string;
    expiresIn: number;
  };
}

const REFUSED = "Server token renewal refused.";

@Injectable()
export class ServerTokenRenewalService {
  private readonly logger = new Logger(ServerTokenRenewalService.name);

  constructor(
    private readonly proof: InstallationProofService,
    private readonly tokens: ServerTokenService,
    private readonly servers: ServerService,
    private readonly ctx: TenantContextService,
  ) {}

  async renew(input: InstallationProofRequestInput): Promise<RenewedServerToken> {
    let verified;
    try {
      verified = await this.proof.verifyForRenewal(input);
    } catch (error) {
      if (error instanceof InstallationProofError || error instanceof UnauthorizedException) {
        this.logger.warn(`Refused server token renewal: ${error.message}`);
        throw new UnauthorizedException(REFUSED);
      }
      throw error;
    }

    const { installation } = verified;
    const server = await this.ctx.runAs(installation.tenantId, undefined, () =>
      this.servers.findById(installation.serverId),
    );
    if (!server || !server.active) {
      this.logger.warn(`Refused server token renewal: server ${installation.serverId} is not active.`);
      throw new UnauthorizedException(REFUSED);
    }

    const token = await this.tokens.signServerToken({
      serverId: installation.serverId,
      tenantId: installation.tenantId,
      installationId: installation.id,
      proofKeyFingerprint: installation.proofKeyFingerprint,
    });
    return { serverToken: { token, expiresIn: SERVER_TOKEN_SECONDS } };
  }
}
