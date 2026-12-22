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

/**
 * Seals a store link's secrets (the PKCE verifier, then the store's credential) for the database,
 * with the engine's AES-256-GCM helpers. The key is derived with HKDF-SHA256 from the engine's
 * private JWT key, which lives in a file beside the database, never in it: a database dump alone
 * reveals no credential. Each secret is bound to its workspace, link and state, so a sealed value
 * moved to another row does not open. Replacing the JWT key makes saved links unreadable; the
 * workspace then disconnects and links again.
 */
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

  /** The secret, or null when it does not open with this key and binding. */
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

/** What a sealed secret is bound to. */
export function linkBinding(tenantId: string, linkId: string, state: "pending" | "linked"): string {
  return JSON.stringify(["theatron-store-link", 1, tenantId, linkId, state]);
}
