import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import type { SealedSecret } from "./link-secrets.ts";

export type StoreLinkRow =
  | { state: "pending"; linkId: string; secret: SealedSecret; approveUrl: string; expiresAt: Date }
  | {
      state: "linked";
      linkId: string;
      secret: SealedSecret;
      workspaceId: string;
      workspaceName: string;
      linkedAt: Date;
    };

interface Raw {
  link_id: string;
  state: "pending" | "linked";
  secret_iv: Buffer;
  secret: Buffer;
  approve_url: string | null;
  expires_at: Date | null;
  workspace_id: string | null;
  workspace_name: string | null;
  linked_at: Date | null;
}

function row(raw: Raw): StoreLinkRow {
  const secret = { iv: new Uint8Array(raw.secret_iv), ciphertext: new Uint8Array(raw.secret) };
  return raw.state === "pending"
    ? { state: "pending", linkId: raw.link_id, secret, approveUrl: raw.approve_url!, expiresAt: raw.expires_at! }
    : {
        state: "linked",
        linkId: raw.link_id,
        secret,
        workspaceId: raw.workspace_id!,
        workspaceName: raw.workspace_name!,
        linkedAt: raw.linked_at!,
      };
}

/**
 * A workspace's one store link. Every change after the start names the link it expects, so two
 * tabs finishing the same link, or a disconnect racing a new start, never overwrite each other.
 */
@Injectable()
export class StoreLinkRepository {
  constructor(private readonly db: DataSource) {}

  async find(tenantId: string): Promise<StoreLinkRow | null> {
    const [found] = await this.db.query<Raw[]>("SELECT * FROM store_links WHERE tenant_id = $1", [tenantId]);
    return found ? row(found) : null;
  }

  /** A new pending link, replacing a pending one; false when the workspace is already linked. */
  async startPending(
    tenantId: string,
    link: { linkId: string; secret: SealedSecret; approveUrl: string; expiresAt: Date },
  ): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `
      INSERT INTO store_links (tenant_id, link_id, state, secret_iv, secret, approve_url, expires_at)
      VALUES ($1, $2, 'pending', $3, $4, $5, $6)
      ON CONFLICT (tenant_id) DO UPDATE SET
        link_id = EXCLUDED.link_id, secret_iv = EXCLUDED.secret_iv, secret = EXCLUDED.secret,
        approve_url = EXCLUDED.approve_url, expires_at = EXCLUDED.expires_at, created_at = now()
      WHERE store_links.state = 'pending'
      RETURNING tenant_id
    `,
      [
        tenantId,
        link.linkId,
        Buffer.from(link.secret.iv),
        Buffer.from(link.secret.ciphertext),
        link.approveUrl,
        link.expiresAt,
      ],
    );
    return rows.length === 1;
  }

  /**
   * Runs `work` on the workspace's pending link while holding its row, so only one request at a
   * time finishes a link. Null when there is no pending link or another request holds it.
   */
  async whilePending<T>(
    tenantId: string,
    work: (row: Extract<StoreLinkRow, { state: "pending" }>, tx: EntityManager) => Promise<T>,
  ): Promise<T | null> {
    return this.db.transaction(async (tx) => {
      let found: Raw[];
      try {
        found = await tx.query<Raw[]>(
          "SELECT * FROM store_links WHERE tenant_id = $1 AND state = 'pending' FOR UPDATE NOWAIT",
          [tenantId],
        );
      } catch (error) {
        if ((error as { driverError?: { code?: string } }).driverError?.code === "55P03") return null;
        throw error;
      }
      const pending = found[0] && row(found[0]);
      return pending?.state === "pending" ? work(pending, tx) : null;
    });
  }

  /** The pending link becomes linked; false when it is no longer the pending one. */
  async markLinked(
    tx: EntityManager,
    tenantId: string,
    linkId: string,
    linked: { secret: SealedSecret; workspaceId: string; workspaceName: string },
  ): Promise<boolean> {
    // A CTE, so the driver answers with the rows rather than an UPDATE's count pair.
    const rows = await tx.query<unknown[]>(
      `
      WITH linked AS (
        UPDATE store_links SET state = 'linked', secret_iv = $3, secret = $4, approve_url = NULL,
          expires_at = NULL, workspace_id = $5, workspace_name = $6, linked_at = now()
        WHERE tenant_id = $1 AND link_id = $2 AND state = 'pending'
        RETURNING tenant_id
      ) SELECT * FROM linked
    `,
      [
        tenantId,
        linkId,
        Buffer.from(linked.secret.iv),
        Buffer.from(linked.secret.ciphertext),
        linked.workspaceId,
        linked.workspaceName,
      ],
    );
    return rows.length === 1;
  }

  /** Forgets this link, in whatever state, if it is still the workspace's. */
  async remove(tenantId: string, linkId: string, tx: EntityManager = this.db.manager): Promise<void> {
    await tx.query("DELETE FROM store_links WHERE tenant_id = $1 AND link_id = $2", [tenantId, linkId]);
  }
}
