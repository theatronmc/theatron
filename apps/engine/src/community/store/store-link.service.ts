import { createHash, randomBytes } from "node:crypto";
import { ConflictException, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type {
  StoreLinkCompletion,
  StoreLinkEnding,
  StoreLinkView,
  StoreUnlinkResult,
} from "@apeyron-engineering/store-contract";
import { StoreClient, StoreLinkRefusal } from "../../STORE_MODULE/ports/store-client.ts";
import { TenantRepository } from "../../TENANCY_MODULE/database/repositories/tenant.repository.ts";
import { LinkSecrets, linkBinding } from "./link-secrets.ts";
import { StoreLinkRepository, type StoreLinkRow } from "./store-link.repository.ts";

/** Who this installation is to a store: Studio's origin (the only return address) and its stable id. */
export abstract class StoreLinkInstance {
  abstract readonly origin: string;
  abstract readonly instanceId: string;
}

type LinkedRow = Extract<StoreLinkRow, { state: "linked" }>;

/** A PKCE verifier (RFC 7636): 32 random bytes, 43 unreserved characters. */
function newVerifier(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier, "ascii").digest("base64url") };
}

function alreadyLinked() {
  return new ConflictException({ code: "STORE_ALREADY_LINKED", message: "Disconnect before linking again." });
}

function view(row: StoreLinkRow | null, ended?: StoreLinkEnding): StoreLinkView {
  if (!row) return ended ? { state: "unlinked", ended } : { state: "unlinked" };
  return row.state === "pending"
    ? { state: "pending", approveUrl: row.approveUrl, expiresAt: row.expiresAt.toISOString() }
    : {
        state: "linked",
        workspace: { id: row.workspaceId, name: row.workspaceName },
        linkedAt: row.linkedAt.toISOString(),
      };
}

/**
 * How a store's refusal of an exchange ends the attempt, or null when it does not: a link not
 * approved yet, or a wrong code, keeps waiting, so whoever hands over a bad code cannot cancel it.
 */
function endingOf(refusal: StoreLinkRefusal): StoreLinkEnding | null {
  switch (refusal.code) {
    case "LINK_PENDING":
    case "LINK_CODE_MISMATCH":
      return null;
    case "LINK_EXPIRED":
      return "expired";
    case "LINK_REVOKED":
      return "declined";
    default:
      return "refused";
  }
}

/**
 * A workspace's link to its store. The engine starts it with a verifier challenge, a person
 * approves it on the store's own page, and the store sends the browser back here with a one-time
 * code; the engine exchanges the verifier and that code once for a credential that it keeps sealed
 * and never hands to Studio. The return address is Studio's origin, set here from the
 * installation's settings; nothing a browser sends changes it, and a code only finishes the link
 * this engine started.
 */
@Injectable()
export class StoreLinkService {
  private readonly logger = new Logger(StoreLinkService.name);

  constructor(
    private readonly links: StoreLinkRepository,
    private readonly tenants: TenantRepository,
    private readonly secrets: LinkSecrets,
    private readonly instance: StoreLinkInstance,
    @Optional() @Inject(StoreClient) private readonly store: StoreClient | null,
  ) {}

  async view(tenantId: string): Promise<StoreLinkView> {
    if (!this.store) return { state: "unavailable" };
    return view(await this.links.find(tenantId));
  }

  async start(tenantId: string): Promise<StoreLinkView> {
    const store = this.requireStore();
    if ((await this.links.find(tenantId))?.state === "linked") throw alreadyLinked();
    const { verifier, challenge } = newVerifier();
    const started = await store.start({
      instanceOrigin: this.instance.origin,
      instanceId: this.instance.instanceId,
      instanceName: (await this.tenants.nameOf(tenantId))?.slice(0, 120) || "Theatron",
      verifierChallenge: challenge,
    });
    const secret = await this.secrets.seal(verifier, linkBinding(tenantId, started.linkId, "pending"));
    const saved = await this.links.startPending(tenantId, {
      linkId: started.linkId,
      secret,
      approveUrl: started.approveUrl,
      expiresAt: new Date(started.expiresAt),
    });
    if (!saved) throw alreadyLinked();
    return view(await this.links.find(tenantId));
  }

  /**
   * Finishes the pending link with the code the store sent the browser back with. The code must be
   * for the link this engine started: one for another link (a link someone else started naming
   * this installation's address) is refused and changes nothing. Safe to repeat: one request at a
   * time finishes a link, and another meanwhile sees it still pending.
   */
  async complete(tenantId: string, { linkId, code }: StoreLinkCompletion): Promise<StoreLinkView> {
    const store = this.requireStore();
    const ended = await this.links.whilePending(tenantId, async (row, tx): Promise<StoreLinkEnding | null> => {
      if (row.linkId !== linkId) {
        throw new ConflictException({
          code: "STORE_LINK_UNKNOWN",
          message: "This is not the link this workspace started.",
        });
      }
      const verifier = await this.secrets.open(row.secret, linkBinding(tenantId, row.linkId, "pending"));
      if (!verifier) {
        await this.links.remove(tenantId, row.linkId, tx);
        return "refused";
      }
      let exchanged;
      try {
        exchanged = await store.exchange({ linkId: row.linkId, verifier, code });
      } catch (error) {
        const ending = error instanceof StoreLinkRefusal ? endingOf(error) : null;
        if (!ending) throw error;
        await this.links.remove(tenantId, row.linkId, tx);
        return ending;
      }
      const secret = await this.secrets.seal(exchanged.instanceToken, linkBinding(tenantId, row.linkId, "linked"));
      await this.links.markLinked(tx, tenantId, row.linkId, {
        secret,
        workspaceId: exchanged.workspace.id,
        workspaceName: exchanged.workspace.name,
      });
      return null;
    });
    return this.after(tenantId, ended);
  }

  /**
   * Asks the store how the pending link stands, and forgets it once it expired or was declined.
   * An approved link waits for its code: the status alone never finishes it, and the answer says it
   * was approved, so a browser that lost the code can start again.
   */
  async check(tenantId: string): Promise<StoreLinkView> {
    const store = this.requireStore();
    let approved = false;
    const ended = await this.links.whilePending(tenantId, async (row, tx): Promise<StoreLinkEnding | null> => {
      const status = await store.status(row.linkId);
      approved = status.state === "approved";
      if (status.state === "pending" || approved) return null;
      await this.links.remove(tenantId, row.linkId, tx);
      return status.state === "expired" ? "expired" : "declined";
    });
    const now = await this.after(tenantId, ended);
    return approved && now.state === "pending" ? { ...now, approved: true } : now;
  }

  /**
   * Revokes the credential at the store, then forgets it. When the store cannot be told, the
   * credential is forgotten anyway and the answer says so: linking the same workspace again from
   * the same Studio address replaces it at the store.
   */
  async disconnect(tenantId: string): Promise<StoreUnlinkResult> {
    const row = await this.links.find(tenantId);
    if (!row) return { revokedAtStore: true };
    if (row.state === "pending") {
      await this.links.remove(tenantId, row.linkId);
      return { revokedAtStore: true };
    }
    let revokedAtStore = false;
    const token = await this.openCredential(tenantId, row);
    if (token && this.store) {
      try {
        await this.store.revoke(row.linkId, token);
        revokedAtStore = true;
      } catch (error) {
        // Already revoked there (by the owner, say): the store no longer accepts it either way.
        if (error instanceof StoreLinkRefusal && ["CREDENTIAL_INVALID", "LINK_REVOKED"].includes(error.code))
          revokedAtStore = true;
        else this.logger.warn(`The store could not revoke link ${row.linkId}; forgetting it locally`);
      }
    }
    await this.links.remove(tenantId, row.linkId);
    return { revokedAtStore };
  }

  /**
   * The workspace's credential, for the calls a linked workspace makes to its store (opening a
   * checkout); null when not linked or unreadable.
   */
  async credential(tenantId: string): Promise<string | null> {
    const row = await this.links.find(tenantId);
    return row?.state === "linked" ? this.openCredential(tenantId, row) : null;
  }

  private openCredential(tenantId: string, row: LinkedRow): Promise<string | null> {
    return this.secrets.open(row.secret, linkBinding(tenantId, row.linkId, "linked"));
  }

  /** The state after a finishing step: the row as it now stands, or how the attempt ended. */
  private async after(tenantId: string, ended: StoreLinkEnding | null): Promise<StoreLinkView> {
    const now = await this.links.find(tenantId);
    return now || !ended ? view(now) : view(null, ended);
  }

  private requireStore(): StoreClient {
    if (!this.store)
      throw new ConflictException({ code: "STORE_OFF", message: "This engine has no store to link to." });
    return this.store;
  }
}
