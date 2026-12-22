import { createPrivateKey, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  decryptDeploymentPayload,
  encryptDeploymentPayload,
  importAesGcmKey,
  type DeploymentCryptoKey,
} from "@apeyron-engineering/shared-types";

export interface SealedSecret {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export class LinkSecrets {
  private constructor(private readonly key: DeploymentCryptoKey) {}

  static async fromPrivateKeyFile(path: string): Promise<LinkSecrets> {
    const der = createPrivateKey(readFileSync(path)).export({ type: "pkcs8", format: "der" });
    const raw = new Uint8Array(hkdfSync("sha256", der, "theatron-community", "store-link-secret:v1", 32));
    return new LinkSecrets(await importAesGcmKey(raw));
  }

  async seal(plaintext: string, binding: string): Promise<SealedSecret> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const { ciphertextWithTag } = await encryptDeploymentPayload({
      plaintext: new TextEncoder().encode(plaintext),
      contentKey: this.key,
      iv,
      associatedData: binding,
    });
    return { iv, ciphertext: ciphertextWithTag };
  }

  async open(sealed: SealedSecret, binding: string): Promise<string | null> {
    try {
      const plain = await decryptDeploymentPayload({
        ciphertextWithTag: sealed.ciphertext,
        contentKey: this.key,
        iv: sealed.iv,
        associatedData: binding,
      });
      return new TextDecoder().decode(plain);
    } catch {
      return null;
    }
  }
}

export function linkBinding(tenantId: string, linkId: string, state: "pending" | "linked"): string {
  return JSON.stringify(["theatron-store-link", 1, tenantId, linkId, state]);
}
