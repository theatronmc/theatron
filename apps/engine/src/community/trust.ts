import { createHash, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  importDeploymentSigningPublicKey,
  verifyDeploymentSigningCertificate,
  type DeploymentSigningCertificate,
} from "@apeyron-engineering/shared-types";
import type { DeploymentTrust } from "../GATEWAY_MODULE/ports/deployment-trust.ts";

export function fingerprint(key: KeyObject) {
  return createHash("sha256")
    .update(key.export({ type: "spki", format: "der" }))
    .digest("hex");
}

export function importSigner(key: KeyObject) {
  const bytes = key.export({ type: "pkcs8", format: "der" });
  return crypto.subtle.importKey("pkcs8", Uint8Array.from(bytes), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ]);
}

export interface InstallationTrust extends DeploymentTrust {
  readonly issuer: string;
  readonly rootFingerprint: string;
}

export async function installationTrust(directory: string): Promise<InstallationTrust> {
  const issuer = createPublicKey(await readFile(join(directory, "issuer.pub")));
  const signer = createPrivateKey(await readFile(join(directory, "signing.key")));
  const certificate: DeploymentSigningCertificate = JSON.parse(
    await readFile(join(directory, "certificate.json"), "utf8"),
  );
  const verifier = await importDeploymentSigningPublicKey(issuer.export({ format: "jwk" }));
  const publicKey = createPublicKey(signer);
  const signingKeyId = fingerprint(publicKey);
  if (
    certificate.formatVersion !== 1 ||
    certificate.alg !== "ECDSA-P256-SHA256" ||
    certificate.issuerKeyId !== fingerprint(issuer) ||
    certificate.subjectKeyId !== signingKeyId ||
    issuer.equals(publicKey) ||
    certificate.publicKeyJwk.d ||
    !publicKey.equals(createPublicKey({ format: "jwk", key: { ...certificate.publicKeyJwk } })) ||
    !(await verifyDeploymentSigningCertificate(certificate, verifier))
  ) {
    throw new Error("Invalid installation signing certificate.");
  }
  const privateKey = await importSigner(signer);
  return {
    rootFingerprint: certificate.issuerKeyId,
    issuer: "theatron-community:" + certificate.issuerKeyId,
    async currentSigningKeys() {
      return { signingKeyId, privateKey, certificate };
    },
  };
}
