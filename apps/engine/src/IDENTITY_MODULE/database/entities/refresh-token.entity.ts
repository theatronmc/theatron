import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

/**
 * A single refresh-token grant. Generalized from the reference RefreshToken entity.
 *
 * Wire value: an opaque, base64url-encoded 32-byte random secret — NOT a JWT. The
 * database stores only its SHA-256 hex (`tokenHash`), so a leaked dump cannot be
 * replayed against the engine, and (unlike a stateless JWT) every grant can be revoked:
 * on logout, on password reset, and on an admin "revoke sessions".
 *
 * Rotation-on-use: each successful `POST /auth/refresh` marks the presented row consumed
 * (`revokedAt`, `replacedByTokenId`) and issues a fresh row. Re-presenting an already
 * consumed token is treated as replay (the token was stolen, or the chain forked) and
 * revokes the whole chain, forcing a real re-login.
 */
@Entity("refresh_tokens")
export class RefreshToken {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index("IDX_refresh_tokens_user_id")
  @Column({ name: "user_id", type: "uuid" })
  userId: string;

  /** SHA-256 hex of the opaque secret. The secret itself is never stored. */
  @Index("IDX_refresh_tokens_token_hash", { unique: true })
  @Column({ name: "token_hash", type: "varchar", length: 64 })
  tokenHash: string;

  @Column({ name: "expires_at", type: "timestamptz" })
  expiresAt: Date;

  @Column({ name: "revoked_at", type: "timestamptz", nullable: true })
  revokedAt: Date | null;

  @Column({ name: "replaced_by_token_id", type: "uuid", nullable: true })
  replacedByTokenId: string | null;

  @Column({ name: "last_used_at", type: "timestamptz", nullable: true })
  lastUsedAt: Date | null;

  /** Best-effort client attribution, for auditing a suspicious chain. */
  @Column({ type: "varchar", length: 64, nullable: true })
  ip: string | null;

  @Column({ name: "user_agent", type: "varchar", length: 512, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
