import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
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

/** The one answer every refusal gets: which check failed is useful to an attacker only. */
const REFUSED = "Server token renewal refused.";

/**
 * Trades a server token — still valid, or expired within the renewal grace — for a fresh one,
 * authenticated by the installation proof (the Ed25519 key only that installation holds).
 *
 * The token used to be minted once, at enrollment, for 30 days and never again, so every linked
 * server fell off the link a month after it was installed and could only come back by re-linking
 * from Studio. The proof is what actually proves "this is that installation"; the token's expiry
 * bounds a STOLEN token, which is useless here without the proof key anyway.
 *
 * Refused, with one opaque 401: an invalid or forged token, one expired beyond the grace, a bad,
 * stale or replayed proof, an installation that is no longer the active one (superseded by a
 * re-link), and a server that is inactive or gone. The plugin treats this 401 as terminal; a 5xx
 * or a network failure it retries.
 */
@Injectable()
export class ServerTokenRenewalService {
  private readonly logger = new Logger(ServerTokenRenewalService.name);

  constructor(
    private readonly proof: InstallationProofService,
    private readonly tokens: ServerTokenService,
    private readonly servers: ServerRepository,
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
    // No tenant frame on this public route: the tenant comes from the row the proof just matched.
    const server = await this.ctx.runAs(installation.tenantId, undefined, () =>
      this.servers.findById(installation.serverId),
    );
    if (!server || !server.active) {
      this.logger.warn(
        `Refused server token renewal: server ${installation.serverId} is not active.`,
      );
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
