import type { ServerLinkDetail } from "@/api/server-runtime";

// Keep in sync with the engine’s enrollment token lifetime.
export const ENROLLMENT_TTL_MS = 15 * 60_000;
const NOTHING_AFTER_MS = 3 * 60_000;

export interface LinkCommand {
  token: string;
  expiresAt: string;
}

const storageKey = (serverId: string) => `theatron.linkCommand.${serverId}`;

/** Reuses the copied command on reopen, so mounting the gate does not revoke it. */
export function readLinkCommand(serverId: string, now: number): LinkCommand | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(serverId)) ?? "null") as Partial<LinkCommand> | null;
    if (!parsed || typeof parsed.token !== "string" || typeof parsed.expiresAt !== "string") return null;
    return Date.parse(parsed.expiresAt) > now ? { token: parsed.token, expiresAt: parsed.expiresAt } : null;
  } catch {
    return null;
  }
}

export function writeLinkCommand(serverId: string, command: LinkCommand): void {
  try {
    localStorage.setItem(storageKey(serverId), JSON.stringify(command));
  } catch {
    // No storage: the command still works for this page view.
  }
}

export function secondsLeft(command: LinkCommand, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(command.expiresAt) - now) / 1000));
}

export function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export type LiveCheck =
  | { state: "listening" | "answered" | "nothing" | "online" }
  | { state: "expired"; reason: "expired" | "revoked" | "used" };

/** A consumed token still means installation is in progress after its expiry time. */
export function liveCheck(link: ServerLinkDetail | undefined, command: LinkCommand | null, now: number): LiveCheck {
  if (link?.status === "online") return { state: "online" };
  const first = link?.firstLink;
  if (first?.token === "consumed") return { state: "answered" };
  if (!command) return { state: "listening" };
  const expiresAt = Date.parse(command.expiresAt);
  const issuedAt = expiresAt - ENROLLMENT_TTL_MS;
  if (first?.lastFailure && Date.parse(first.lastFailure.at) > issuedAt) {
    return { state: "expired", reason: first.lastFailure.reason };
  }
  if (expiresAt <= now) return { state: "expired", reason: "expired" };
  return { state: now - issuedAt >= NOTHING_AFTER_MS ? "nothing" : "listening" };
}

/** @public */
export function formatCountdown(command: LinkCommand, now: number): string {
  return formatClock(secondsLeft(command, now));
}
