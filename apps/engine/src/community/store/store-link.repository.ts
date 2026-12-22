import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { present } from "engine/shared/present.ts";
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
    ? {
        state: "pending",
        linkId: raw.link_id,
        secret,
        approveUrl: present(raw.approve_url, "approve_url"),
        expiresAt: present(raw.expires_at, "expires_at"),
      }
    : {
        state: "linked",
        linkId: raw.link_id,
        secret,
        workspaceId: present(raw.workspace_id, "workspace_id"),
        workspaceName: present(raw.workspace_name, "workspace_name"),
        linkedAt: present(raw.linked_at, "linked_at"),
      };
}

@Injectable()
export class StoreLinkRepository {
  constructor(private readonly db: DataSource) {}

  async find(tenantId: string): Promise<StoreLinkRow | null> {
    const [found] = await this.db.query<Raw[]>("SELECT * FROM store_links WHERE tenant_id = $1", [tenantId]);
    return found ? row(found) : null;
  }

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

  async remove(tenantId: string, linkId: string, tx: EntityManager = this.db.manager): Promise<void> {
    await tx.query("DELETE FROM store_links WHERE tenant_id = $1 AND link_id = $2", [tenantId, linkId]);
  }
}
