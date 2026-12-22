import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { signDeploymentSigningCertificate } from "@apeyron-engineering/shared-types";
import { fingerprint, importSigner } from "./trust.ts";

export async function provisionTrust(directory: string, origin: string) {
  const url = new URL(origin);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.origin !== origin || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) {
    throw new Error("Expected an HTTPS engine origin or local HTTP loopback.");
  }
  const issuer = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signer = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = issuer.publicKey.export({ type: "spki", format: "pem" }).toString();
  const certificate = await signDeploymentSigningCertificate(
    {
      formatVersion: 1,
      alg: "ECDSA-P256-SHA256",
      subjectKeyId: fingerprint(signer.publicKey),
      issuerKeyId: fingerprint(issuer.publicKey),
      issuedAt: new Date().toISOString(),
      publicKeyJwk: signer.publicKey.export({ format: "jwk" }),
    },
    await importSigner(issuer.privateKey),
  );

  const config = [
    "engine-url: " + JSON.stringify(origin),
    "auto-update: false",
    "product-root-public-key: |",
    ...publicKey
      .trim()
      .split("\n")
      .map((line) => "  " + line),
    "",
  ].join("\n");
  const runtime = join(directory, "runtime");
  await mkdir(directory, { mode: 0o700 });
  await mkdir(runtime, { mode: 0o700 });
  const options = { mode: 0o600, flag: "wx" };
  await writeFile(join(directory, "issuer.key"), issuer.privateKey.export({ type: "pkcs8", format: "pem" }), options);
  await writeFile(join(runtime, "signing.key"), signer.privateKey.export({ type: "pkcs8", format: "pem" }), options);
  await writeFile(join(runtime, "issuer.pub"), publicKey, options);
  await writeFile(join(runtime, "certificate.json"), JSON.stringify(certificate), options);
  await writeFile(join(directory, "config.yml"), config, options);
  return certificate.issuerKeyId;
}
