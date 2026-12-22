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

export type PublicationSection = "settings" | "permissions" | "studio";

export type PublicationArea =
  "settings" | "permissions" | "studio:quests" | "studio:npcs" | "studio:items" | "studio:world" | "extensions";

export function publicationScopesOf(
  scope: PublicationArea | readonly PublicationArea[] | undefined,
): readonly PublicationArea[] {
  if (!scope) return [];
  return typeof scope === "string" ? [scope] : scope;
}

export type PublicationDelivery = "idle" | "pending" | "delivering" | "restart-required" | "failed";

export interface ServerPublicationState {
  count: number;
  sections: ReadonlySet<PublicationSection>;
  scopes: ReadonlySet<PublicationArea>;
  blocked: boolean;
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

export function publicationChangeCount(diff: PublicationReviewDiff): number {
  return diff.groups.reduce((total, group) => total + group.changes.length, 0);
}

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
  scopes?: Record<
    PublicationScope,
    {
      sourceHash: string | null;
      changed: boolean;
      publishable: boolean;
      diagnostics?: Array<{ code: string; message: string }>;
    }
  >;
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
    status: "pending" | "superseded" | "delivering" | "staged" | "delivered" | "applied" | "failed";
    updatedAt: string;
    lastError?: { message: string; code?: "server-restart-required" } | null;
  } | null;
};

export function isDeliveryInProgress(status: string | undefined): boolean {
  return status === "pending" || status === "delivering" || status === "staged" || status === "delivered";
}

export function invalidatePublicationState(queryClient: QueryClient, serverId?: string) {
  return queryClient.invalidateQueries({
    queryKey: serverId ? queryKeys.publicationReview.detail(serverId) : queryKeys.publicationReview.all,
  });
}
