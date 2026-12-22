import { ConfigService } from "@nestjs/config";
import type { LauncherInstance } from "engine/shared/launcher-instance.ts";
import { enrollmentToken } from "engine/modules/gateway/policies/enrollment-code.ts";
import { BadRequestException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { InjectMetric } from "@willsoto/nestjs-prometheus";
import type { Counter } from "prom-client";
import { DeploymentTrust } from "engine/modules/gateway/ports/deployment-trust.ts";
import { createHash, createPublicKey, type KeyObject } from "node:crypto";
import { hashEnrollmentToken } from "./installation-enrollment-token.service.ts";
import {
  EnrollmentRefusedError,
  ServerInstallationRepository,
} from "engine/modules/gateway/database/repositories/server-installation.repository.ts";
import { ENROLLMENT_ATTEMPTS_METRIC } from "engine/modules/gateway/gateway.constants.ts";
import { ServerTokenService, SERVER_TOKEN_SECONDS } from "./server-token.service.ts";
import { SealedDeploymentEnvelopeService } from "./sealed-deployment-envelope.service.ts";
import type { EnrollInstallationDto } from "engine/modules/gateway/dtos/enroll-installation.dto.ts";
import type { ServerInstallationCertificate } from "engine/modules/gateway/database/entities/server-installation.entity.ts";

export interface InstallationEnrollment {
  installationId: string;
  tenantId: string;
  serverId: string;
  proofKeyFingerprint: string;
  wrappingKeyFingerprint: string;
  certificate: ServerInstallationCertificate;
  serverToken: {
    token: string;
    expiresIn: number;
  };
}

@Injectable()
export class InstallationEnrollmentService {
  private readonly logger = new Logger(InstallationEnrollmentService.name);

  constructor(
    private readonly trust: DeploymentTrust,
    private readonly config: ConfigService,
    private readonly installations: ServerInstallationRepository,
    private readonly tokens: ServerTokenService,
    private readonly envelopes: SealedDeploymentEnvelopeService,
    @InjectMetric(ENROLLMENT_ATTEMPTS_METRIC) private readonly attempts: Counter<"outcome">,
  ) {}

  async enroll(dto: EnrollInstallationDto): Promise<InstallationEnrollment> {
    const token = enrollmentToken(dto.enrollmentToken, this.config.get<LauncherInstance>("launcher"));
    const keys = parseInstallationPublicKeys(dto);

    const installation = await this.installations
      .enrollWithTokenAcrossTenants({
        enrollmentRequestId: dto.enrollmentRequestId,
        tokenHash: hashEnrollmentToken(token, this.trust.issuer),
        ...keys,
      })
      .catch(async (err: unknown) => {
        if (err instanceof EnrollmentRefusedError) {
          this.attempts.inc({ outcome: err.refusal.reason });
          // Diagnostic only: the plugin's 401 must survive a failed write.
          await this.installations
            .recordEnrollmentFailureAcrossTenants(err.refusal)
            .catch((writeErr: Error) =>
              this.logger.error(
                `Failed to record enrollment failure ${err.refusal.reason} for server ${err.refusal.serverId}: ${writeErr.message}`,
              ),
            );
        } else if (err instanceof UnauthorizedException) {
          this.attempts.inc({ outcome: "unknown" });
        }
        throw err;
      });
    this.attempts.inc({ outcome: "ok" });
    await this.envelopes.reEnvelopeLatestForInstallation(installation);

    return this.toEnrollmentResponse(installation);
  }

  private async toEnrollmentResponse(installation: {
    id: string;
    tenantId: string;
    serverId: string;
    proofKeyFingerprint: string;
    wrappingKeyFingerprint: string;
    certificate: ServerInstallationCertificate;
  }): Promise<InstallationEnrollment> {
    const serverToken = await this.tokens.signServerToken({
      serverId: installation.serverId,
      tenantId: installation.tenantId,
      installationId: installation.id,
      proofKeyFingerprint: installation.proofKeyFingerprint,
    });

    return {
      installationId: installation.id,
      tenantId: installation.tenantId,
      serverId: installation.serverId,
      proofKeyFingerprint: installation.proofKeyFingerprint,
      wrappingKeyFingerprint: installation.wrappingKeyFingerprint,
      certificate: installation.certificate,
      serverToken: {
        token: serverToken,
        expiresIn: SERVER_TOKEN_SECONDS,
      },
    };
  }
}

function parseInstallationPublicKeys(input: { proofPublicKeyPem: string; wrappingPublicKeyPem: string }): {
  proofPublicKeyPem: string;
  proofKeyFingerprint: string;
  wrappingPublicKeyPem: string;
  wrappingKeyFingerprint: string;
} {
  const proof = parsePublicKey(input.proofPublicKeyPem, "Proof public key is not a valid Ed25519 public key.");
  if (proof.asymmetricKeyType !== "ed25519") {
    throw new BadRequestException("Proof public key is not a valid Ed25519 public key.");
  }
  const wrapping = parsePublicKey(
    input.wrappingPublicKeyPem,
    "Wrapping public key is not a valid RSA-3072 public key.",
  );
  if (
    wrapping.asymmetricKeyType !== "rsa" ||
    typeof wrapping.asymmetricKeyDetails?.modulusLength !== "number" ||
    wrapping.asymmetricKeyDetails.modulusLength < 3072
  ) {
    throw new BadRequestException("Wrapping public key is not a valid RSA-3072 public key.");
  }
  return {
    proofPublicKeyPem: exportSpkiPem(proof),
    proofKeyFingerprint: fingerprintPublicKey(proof),
    wrappingPublicKeyPem: exportSpkiPem(wrapping),
    wrappingKeyFingerprint: fingerprintPublicKey(wrapping),
  };
}

function parsePublicKey(pem: string, message: string): KeyObject {
  try {
    return createPublicKey(pem);
  } catch {
    throw new BadRequestException(message);
  }
}

function exportSpkiPem(key: KeyObject): string {
  return key.export({ format: "pem", type: "spki" }).toString();
}

function fingerprintPublicKey(key: KeyObject): string {
  const der = key.export({ format: "der", type: "spki" });
  return createHash("sha256").update(der).digest("hex");
}
