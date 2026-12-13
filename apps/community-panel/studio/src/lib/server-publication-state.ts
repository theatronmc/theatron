import type { QueryClient } from "@tanstack/react-query";
import type {
  PublicationChange,
  PublicationFlowRuntimeSummary,
  PublicationGroupId,
  PublicationReviewAdvisory,
  PublicationReviewDiff,
  PublicationReviewToken,
  PublicationScope,
} from "@apeyron-engineering/shared-types";
import { queryKeys } from "@/lib/query-keys";

/** The server-rail items that can carry a dot for saved work waiting to be published. */
export type PublicationSection = "settings" | "permissions" | "studio";

/** Finer than a section: the area of the product a change was made in. */
export type PublicationArea =
  | "settings"
  | "permissions"
  | "studio:quests"
  | "studio:npcs"
  | "studio:items"
  | "studio:world"
  | "extensions";

/** A scope as a list: one area, several, or none. */
export function publicationScopesOf(scope: PublicationArea | readonly PublicationArea[] | undefined): readonly PublicationArea[] {
  if (!scope) return [];
  return typeof scope === "string" ? [scope] : scope;
}

/**
 * Where the last publication stands: `pending` is accepted and waiting for the server to take it,
 * `delivering` covers delivering, staged and delivered (the server is applying it).
 */
export type PublicationDelivery = "idle" | "pending" | "delivering" | "restart-required" | "failed";

export interface ServerPublicationState {
  /** The rows the Publish page lists: top-level changes of every group, children not counted. */
  count: number;
  sections: ReadonlySet<PublicationSection>;
  scopes: ReadonlySet<PublicationArea>;
  /** Blocking diagnostics and nothing else to publish: Publish warns instead of counting. */
  blocked: boolean;
  /** Only the resource pack or the Bedrock Pack changed: nothing to count, still something to publish. */
  presentationChanged: boolean;
  delivery: PublicationDelivery;
}

export const NO_PUBLICATION_STATE: ServerPublicationState = {
  count: 0,
  sections: new Set(),
  scopes: new Set(),
  blocked: false,
  presentationChanged: false,
  delivery: "idle",
};

/** Product resources the review will publish: the top-level changes across its groups, children not counted. */
export function publicationChangeCount(diff: PublicationReviewDiff): number {
  return diff.groups.reduce((total, group) => total + group.changes.length, 0);
}

/** A delivery that was accepted and is waiting for the server to restart before it can apply. */
export function isWaitingForServerRestart(
  delivery:
    | {
        status?: string;
        lastError?: { code?: string } | null;
      }
    | null
    | undefined,
): boolean {
  return delivery?.status === "pending" && delivery.lastError?.code === "server-restart-required";
}

const GROUP_AREAS: Partial<Record<PublicationGroupId, PublicationArea>> = {
  quests: "studio:quests",
  npcs: "studio:npcs",
  items: "studio:items",
  world: "studio:world",
  permissions: "permissions",
};

/**
 * The `server-rules` group mixes three products, told apart by the category the review gives a
 * change: the server's own settings (`Server rules`), the Game rules graphs authored in Studio
 * (`Game rules`, filed under `studio:world`) and the rule extensions (`Extensions`, which have no
 * rail item).
 */
const SERVER_RULES_AREAS: Record<string, PublicationArea> = {
  "Server rules": "settings",
  "Game rules": "studio:world",
  Extensions: "extensions",
};

function areaOf(group: PublicationGroupId, change: PublicationChange): PublicationArea | null {
  return group === "server-rules" ? (SERVER_RULES_AREAS[change.category] ?? null) : (GROUP_AREAS[group] ?? null);
}

function sectionOf(area: PublicationArea): PublicationSection | null {
  if (area === "extensions") return null;
  return area.startsWith("studio:") ? "studio" : (area as PublicationSection);
}

function deliveryOf(review: PublicationReviewResponse): PublicationDelivery {
  const delivery = review.pending?.delivery;
  if (isWaitingForServerRestart(delivery)) return "restart-required";
  if (delivery?.status === "failed") return "failed";
  if (delivery?.status === "pending") return "pending";
  return isDeliveryInProgress(delivery?.status) ? "delivering" : "idle";
}

export function derivePublicationState(review: PublicationReviewResponse | undefined): ServerPublicationState {
  if (!review) return NO_PUBLICATION_STATE;
  const sections = new Set<PublicationSection>();
  const scopes = new Set<PublicationArea>();
  const count = publicationChangeCount(review.diff);
  for (const group of review.diff.groups) {
    for (const change of group.changes) {
      const area = areaOf(group.id, change);
      if (!area) continue;
      scopes.add(area);
      const section = sectionOf(area);
      if (section) sections.add(section);
    }
  }
  return {
    count,
    sections,
    scopes,
    blocked: review.diagnostics.length > 0 && count === 0,
    presentationChanged: review.presentationChanged,
    delivery: deliveryOf(review),
  };
}

export type PublicationReviewResponse = {
  review: PublicationReviewToken & { candidateContentHash: string | null };
  publishable: boolean;
  hasSavedChanges: boolean;
  presentationChanged: boolean;
  noGameplayChange: boolean;
  alreadyAccepted: boolean;
  diff: PublicationReviewDiff;
  diagnostics: Array<{
    code: string;
    path: string;
    message: string;
    details?: Record<string, unknown>;
  }>;
  advisories: PublicationReviewAdvisory[];
  capabilityPreflight: {
    status: "compatible" | "missing_capabilities" | "unknown";
    missingCapabilities: Array<{ key: string; label: string; message: string }>;
  } | null;
  flowRuntimeSummary: PublicationFlowRuntimeSummary;
  active: PublicationHistoryItem | null;
  pending: PublicationHistoryItem | null;
  scopes?: Record<PublicationScope, {
    sourceHash: string | null;
    changed: boolean;
    publishable: boolean;
    /** What blocks this scope, e.g. `resource-pack.plan-size` measured on the pack it builds. */
    diagnostics?: Array<{ code: string; message: string }>;
  }>;
};

export type PublicationHistoryItem = {
  publicationId?: string;
  publishedAt: string;
  scope?: PublicationScope;
  actor: { kind: "human" | "system" | "legacy"; displayName: string };
  message: string | null;
  counts: { added: number; modified: number; removed: number };
  retryable?: boolean;
  delivery: {
    status:
      | "pending"
      | "superseded"
      | "delivering"
      | "staged"
      | "delivered"
      | "applied"
      | "failed";
    updatedAt: string;
    lastError?: { message: string; code?: "server-restart-required" } | null;
  } | null;
};

export function isDeliveryInProgress(status: string | undefined): boolean {
  return (
    status === "pending" ||
    status === "delivering" ||
    status === "staged" ||
    status === "delivered"
  );
}

/**
 * Every action that changes a server's Working Draft calls this, so the publication state the rails
 * and the bottom bar read is refetched at once: there is no polling to catch it later. Without a
 * `serverId` (a composition write knows only its composition) every server's review is refetched,
 * which in practice is the one the open workspace has mounted.
 */
export function invalidatePublicationState(
  queryClient: QueryClient,
  serverId?: string,
) {
  return queryClient.invalidateQueries({
    queryKey: serverId
      ? queryKeys.publicationReview.detail(serverId)
      : queryKeys.publicationReview.all,
  });
}
