import { useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePublicationReview, useServerRuntimePublishState } from "@/api/publication";
import {
  derivePublicationState,
  invalidatePublicationState,
  isDeliveryInProgress,
  publicationScopesOf,
  type PublicationArea,
  type ServerPublicationState,
} from "@/lib/server-publication-state";

// Runtime delivery is polled separately because a review compiles the full draft.
const SHELL_REVIEW_OPTIONS = { refetchOnWindowFocus: true, refetchInterval: false } as const;

export function useServerPublicationReview(serverId: string | undefined) {
  return usePublicationReview(serverId, SHELL_REVIEW_OPTIONS);
}

export function useServerPublicationState(serverId: string | undefined): ServerPublicationState {
  const review = useServerPublicationReview(serverId);
  return useMemo(() => derivePublicationState(review.data), [review.data]);
}

/** Mount once per server view to refresh the review when a delivery changes. */
export function usePublicationDeliveryWatch(serverId: string | undefined): void {
  const queryClient = useQueryClient();
  const review = useServerPublicationReview(serverId);
  const reviewDelivery = review.data?.pending?.delivery;
  const inProgress = isDeliveryInProgress(reviewDelivery?.status);
  const runtime = useServerRuntimePublishState(serverId, {
    enabled: !!serverId && inProgress,
    refetchInterval: (query) => (isDeliveryInProgress(query.state.data?.delivery?.status) ? 5000 : false),
  });
  // A restart request keeps the status `pending` and only sets the error code, so both are compared.
  const runtimeSignature = deliverySignature(runtime.data?.delivery);
  const reviewSignature = deliverySignature(reviewDelivery);
  const last = useRef<{ serverId: string | undefined; signature: string } | undefined>(undefined);
  useEffect(() => {
    if (!inProgress || last.current?.serverId !== serverId) last.current = undefined;
    if (!inProgress) return;
    // A cached answer from before this delivery says nothing until a fresh one replaces it.
    if (runtime.isFetching || runtimeSignature === undefined) return;
    const previous = last.current?.signature ?? reviewSignature;
    last.current = { serverId, signature: runtimeSignature };
    if (runtimeSignature !== previous) void invalidatePublicationState(queryClient, serverId);
  }, [inProgress, runtime.isFetching, runtimeSignature, reviewSignature, queryClient, serverId]);
}

function deliverySignature(
  delivery: { status?: string; lastError?: { code?: string } | null } | null | undefined,
): string | undefined {
  if (!delivery?.status) return undefined;
  return `${delivery.status}:${delivery.lastError?.code ?? ""}`;
}

export function useHasUnpublishedChanges(
  serverId: string | undefined,
  scope: PublicationArea | readonly PublicationArea[] | undefined,
): boolean {
  const { scopes } = useServerPublicationState(serverId);
  return publicationScopesOf(scope).some((area) => scopes.has(area));
}
