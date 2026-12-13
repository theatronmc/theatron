import {
  constants,
  createCipheriv,
  createHash,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
  sign,
} from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const canonical = (value: Json): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key]!)}`).join(",")}}`;
};
const sha256 = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const base64url = (value: Uint8Array) => Buffer.from(value).toString("base64url");

const root = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const deployment = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const installation = generateKeyPairSync("rsa", { modulusLength: 3072 });
const wrappingKeyFingerprint = "fixture-wrap-key";
const signingKeyId = "fixture-signing-key";

const signature = (payload: Json, privateKey: typeof root.privateKey) => base64url(sign(
  "sha256",
  Buffer.from(canonical(payload), "utf8"),
  { key: privateKey, dsaEncoding: "ieee-p1363" },
));

const certificatePayload = {
  alg: "ECDSA-P256-SHA256",
  formatVersion: 1,
  issuedAt: "2026-08-22T00:00:00.000Z",
  issuerKeyId: "fixture-product-root",
  publicKeyJwk: deployment.publicKey.export({ format: "jwk" }),
  subjectKeyId: signingKeyId,
} satisfies Json;
const certificate = {
  ...certificatePayload,
  rootSignature: signature(certificatePayload, root.privateKey),
};

const seal = (metadata: Record<string, Json>, plaintext: Uint8Array, assetEnvelopeRefs?: Json[]) => {
  const contentKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", contentKey, iv);
  cipher.setAAD(Buffer.from(canonical(metadata), "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const wrappedContentKey = publicEncrypt({
    key: installation.publicKey,
    oaepHash: "sha256",
    padding: constants.RSA_PKCS1_OAEP_PADDING,
  }, contentKey);
  const unsigned: Record<string, Json> = {
    metadata,
    encryption: {
      alg: "AES-256-GCM",
      iv: base64url(iv),
      tagLengthBits: 128,
      ciphertextSha256: sha256(ciphertext),
    },
    keyWrap: {
      alg: "RSA-OAEP-256",
      wrappingKeyFingerprint,
      wrappedContentKey: base64url(wrappedContentKey),
    },
    ciphertext: base64url(ciphertext),
    signing: {
      alg: "ECDSA-P256-SHA256",
      signingKeyId,
      certificate,
    },
  };
  if (assetEnvelopeRefs) unsigned.assetEnvelopeRefs = assetEnvelopeRefs;
  return { ...unsigned, signature: signature(unsigned, deployment.privateKey) };
};

const assetPlaintext = Uint8Array.from([1, 2, 3, 4, 5, 6, 7]);
const assetHash = sha256(assetPlaintext);
const assetRef = {
  hash: assetHash,
  logicalPath: "textures/fixture.png",
  mediaType: "image/png",
  sizeBytes: assetPlaintext.byteLength,
};
const resourcePack = {
  artifactSha256: "d".repeat(64),
  minecraftSha1: "e".repeat(40),
  packFormat: 46,
  presentationKeys: ["theatron:item/fixture_texture"],
  prompt: "Theatron story assets",
  required: true,
  sizeBytes: 4096,
  type: "manifest",
  uri: "https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip",
  uuid: "123e4567-e89b-12d3-a456-426614174001",
};
const runtimeSnapshot = {
  assets: [assetRef],
  formatVersion: 1,
  requiredCapabilities: ["content"],
  resources: [{
    assetHashes: [assetHash],
    body: {
      capabilities: [],
      carrier: { material: "minecraft:paper" },
      dataComponents: {},
      mechanics: [],
      persistentData: [],
      presentation: {
        key: "theatron:item/fixture_texture",
        name: "Fixture Texture",
      },
      presentationInputHash: "a".repeat(64),
      recipes: [],
    },
    key: "theatron:fixture_texture",
    kind: "theatron:content.item",
    requiredCapabilities: ["content"],
    schemaVersion: 1,
  }],
} satisfies Json;
const plaintext = Buffer.from(canonical(runtimeSnapshot), "utf8");
const envelope = seal({
  acquiredDeploymentId: "acquired-fixture",
  exactTarget: "paper-1.21.4",
  formatVersion: 2,
  installationId: "installation-fixture",
  presentationInputHash: "a".repeat(64),
  resourcePack,
  runtimeSnapshotContentHash: sha256(plaintext),
  runtimeSnapshotSizeBytes: plaintext.byteLength,
  serverId: "server-fixture",
  tenantId: "tenant-fixture",
  type: "runtime-snapshot",
}, plaintext, [assetRef]);
const assetEnvelope = seal({
  acquiredDeploymentId: "acquired-fixture",
  assetHash,
  assetSizeBytes: assetPlaintext.byteLength,
  formatVersion: 1,
  installationId: "installation-fixture",
  logicalPath: "textures/fixture.png",
  mediaType: "image/png",
  serverId: "server-fixture",
  tenantId: "tenant-fixture",
  type: "asset",
}, assetPlaintext);

const fixture = {
  tenantId: "tenant-fixture",
  serverId: "server-fixture",
  installationId: "installation-fixture",
  wrappingKeyFingerprint,
  productRootPublicKeyPem: root.publicKey.export({ type: "spki", format: "pem" }),
  installationPrivateKeyPem: installation.privateKey.export({ type: "pkcs8", format: "pem" }),
  plaintext: base64url(plaintext),
  assetPlaintext: base64url(assetPlaintext),
  assetHash,
  envelope,
  assetEnvelope,
};

const output = resolve(import.meta.dir, "../../specs/fixtures/resource-pack/sealed-runtime-envelope.fixture.json");
writeFileSync(output, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
console.log(output);
