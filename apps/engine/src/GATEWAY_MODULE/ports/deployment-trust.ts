import type { DeploymentCryptoKey, DeploymentSigningCertificate } from "@apeyron-engineering/shared-types";

export interface DeploymentSigningKeys {
  signingKeyId: string;
  privateKey: DeploymentCryptoKey;
  certificate: DeploymentSigningCertificate;
}

export abstract class DeploymentTrust {
  abstract readonly issuer: string | null;
  abstract currentSigningKeys(): Promise<DeploymentSigningKeys>;
}
