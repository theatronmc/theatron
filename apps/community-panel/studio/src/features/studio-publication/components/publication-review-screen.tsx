"use client";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { NumberSubtle, Presence, SkeletonReveal, SuccessCheck, TextSwap } from "@apeyron-engineering/shared-components/motion";
import {
  AlertTriangle,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { usePublicationHistory, useRetryPublicationDelivery } from "@/features/studio-publication/api/publication-history";
import { useRetryResourcePackBuild } from "@/features/studio-publication/api/retry-resource-pack-build";
import { usePublishServerRuntime, useResourcePackBuilds } from "@/features/authoring-kernel/public";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerPublicationReview } from "@/hooks/use-server-publication-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/components/ui/utils";
import { DiffPanel, PublicationWarnings } from "./publication-review-diff";
import { isDeliveryInProgress, type PublicationReviewResponse } from "@/lib/server-publication-state";
import {
  PendingPublicationNotice,
  PublicationHistoryPanel,
} from "./publication-history-panel";
import { ResourcePackBuildPanel } from "./resource-pack-build-panel";
import { useExtensionInstallation } from "@/api/extension-installation";
import { useTranslations } from "next-intl";
import { isPublicationReviewCurrent, publicationReviewStatusLabel } from "./publication-review-status";

export function PublicationReviewScreen({ serverId }: { serverId: string }) {
  const t = useTranslations("PublicationReview");
  const review = useServerPublicationReview(serverId);
  const history = usePublicationHistory(serverId);
  const installation = useExtensionInstallation(serverId);
  const publish = usePublishServerRuntime({ meta: { errorFallback: t("publishFailed") } });
  const retry = useRetryPublicationDelivery({ meta: { errorFallback: t("retryFailed") } });
  const packBuilds = useResourcePackBuilds(serverId);
  const retryPack = useRetryResourcePackBuild({ meta: { errorFallback: t("buildRetryFailed") } });
  const { isWorkspaceAdmin: canPublish, isLoading: roleLoading } = useAuthorization();
  const [message, setMessage] = useState("");
  const [messageDialogOpen, setMessageDialogOpen] = useState(false);
  const [openedAt] = useState(Date.now);
  const [justAccepted, setJustAccepted] = useState(false);
  useEffect(() => {
    if (!justAccepted) return;
    const id = setTimeout(() => setJustAccepted(false), 6000);
    return () => clearTimeout(id);
  }, [justAccepted]);
  const data = review.data && isPublicationReviewCurrent({
    hasData: true,
    dataUpdatedAt: review.dataUpdatedAt,
    isFetching: review.isFetching,
    isPolling: isDeliveryInProgress(review.data.pending?.delivery?.status),
  }, openedAt) ? review.data : null;
  const historyItems = history.data?.pages.flatMap((page) => page.items) ?? [];

  const accept = async (publishMessage: string | null) => {
    if (!canPublish || !data?.publishable || publish.isPending) return;
    try {
      await publish.mutateAsync({
        serverId,
        idempotencyKey: crypto.randomUUID(),
        review: {
          sourceHash: data.review.sourceHash,
          candidateContentHash: data.review.candidateContentHash,
          activeContentHash: data.review.activeContentHash,
          activeDeploymentId: data.review.activeDeploymentId,
        },
        message: publishMessage?.trim() || null,
      });
      setMessage("");
      setMessageDialogOpen(false);
      // Avoid a duplicate review request after the mutation invalidates it.
      void packBuilds.refetch();
      setJustAccepted(true);
      toast.success(t("accepted"));
    } catch {
      void review.refetch();
    }
  };

  const retryPublication = (publicationId: string) => {
    retry.mutate({ serverId, publicationId }, { onSuccess: () => toast.success(t("retryStarted")) });
  };

  const retryResourcePackBuild = (buildId: string) => {
    retryPack.mutate(
      { serverId, buildId },
      {
        onSuccess: () => {
          void review.refetch();
          toast.success(t("buildRetryStarted"));
        },
      },
    );
  };

  if (review.isError) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-8 sm:px-8">
        <div className="glass w-full max-w-lg rounded-[28px] p-6 text-center sm:p-8">
          <AlertTriangle className="text-destructive-text mx-auto size-8" />
          <p className="mt-4 font-semibold">
            {t("reviewError")}
          </p>
          <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm">
            {review.error.message}
          </p>
          <Button
            variant="secondary"
            className="mt-5"
            onClick={() => void review.refetch()}
          >
            <RefreshCw />
            {t("tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <main className="flex w-full flex-col gap-6">
      <PublicationSummaryHero
        data={data}
        isPublishing={publish.isPending}
        isRefreshing={review.isFetching}
        accepted={justAccepted}
        canPublish={canPublish}
        roleLoading={roleLoading}
        onOpenMessageDialog={() => setMessageDialogOpen(true)}
        onPublishDirect={() => void accept(null)}
        onRefresh={() => void review.refetch()}
      />

      <PublishMessageDialog
        open={messageDialogOpen}
        onOpenChange={setMessageDialogOpen}
        message={message}
        setMessage={setMessage}
        isPublishing={publish.isPending}
        isPreparing={!data}
        onPublish={() => {
          setMessageDialogOpen(false);
          void accept(message);
        }}
      />

      <PublicationWarnings data={data} serverId={serverId} installation={installation.data} />
      <Presence show={Boolean(data?.pending)}>
        {data?.pending ? <PendingPublicationNotice item={data.pending} /> : null}
      </Presence>
      <DiffPanel data={data} />
      <ResourcePackBuildPanel
        builds={packBuilds.data ?? []}
        isLoading={packBuilds.isPending}
        isRetrying={retryPack.isPending}
        onRetry={retryResourcePackBuild}
      />
      <PublicationHistoryPanel
        items={historyItems}
        isLoading={history.isPending}
        hasNextPage={history.hasNextPage}
        isFetchingNextPage={history.isFetchingNextPage}
        onFetchNextPage={() => void history.fetchNextPage()}
        onRetry={retryPublication}
        retrying={retry.isPending}
      />
    </main>
  );
}

function PublicationSummaryHero({
  data,
  isPublishing,
  isRefreshing,
  accepted,
  canPublish,
  roleLoading,
  onOpenMessageDialog,
  onPublishDirect,
  onRefresh,
}: {
  data: PublicationReviewResponse | null;
  isPublishing: boolean;
  isRefreshing: boolean;
  accepted: boolean;
  canPublish: boolean;
  roleLoading: boolean;
  onOpenMessageDialog: () => void;
  onPublishDirect: () => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("PublicationReview");
  return (
    <section className="relative -mx-4 -mt-8 flex min-h-[360px] shrink-0 items-end overflow-hidden rounded-none p-6 sm:-mx-8 sm:-mt-10 sm:p-8 md:mx-0 md:mt-0 md:rounded-[28px]">
      <div className="absolute inset-0 [mask-image:linear-gradient(to_bottom,black_50%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,black_50%,transparent_100%)] md:[mask-image:none] md:[-webkit-mask-image:none]">
        <Image
          src="/posters/app/mc-hero.png"
          fill
          sizes="100vw"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="from-background via-background/70 to-background/20 absolute inset-0 bg-gradient-to-t" />
      </div>

      <div className="relative z-10 flex w-full flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
          <HeroStat label={t("added")} loading={!data} tone="text-status-online">
            <NumberSubtle value={data?.diff.counts.added} />
          </HeroStat>
          <HeroStat label={t("modified")} loading={!data} tone="text-status-warning">
            <NumberSubtle value={data?.diff.counts.modified} />
          </HeroStat>
          <HeroStat label={t("removed")} loading={!data} tone="text-destructive-text">
            <NumberSubtle value={data?.diff.counts.removed} />
          </HeroStat>
          <HeroStat label={t("status")} loading={!data}>
            <TextSwap variant="soft" value={data ? publicationReviewStatusLabel({ ...data, t }) : ""} />
          </HeroStat>
        </div>

        <div className="glass w-full rounded-[28px] p-4 lg:max-w-[460px]">
          <Presence show={accepted}>
            <p className="text-status-online mb-4 flex items-center gap-2 text-sm font-medium">
              <SuccessCheck size={24} className="shrink-0" />
              {t("acceptedShort")}
            </p>
          </Presence>
          <PublicationPublishActions
            publishable={!!data?.publishable}
            canPublish={canPublish}
            roleLoading={roleLoading}
            isPreparing={!data}
            isPublishing={isPublishing}
            isRefreshing={isRefreshing}
            onOpenMessageDialog={onOpenMessageDialog}
            onPublishDirect={onPublishDirect}
            onRefresh={onRefresh}
          />
        </div>
      </div>
    </section>
  );
}

export function PublicationPublishActions({
  publishable,
  canPublish,
  roleLoading = false,
  isPreparing = false,
  isPublishing,
  isRefreshing,
  onOpenMessageDialog,
  onPublishDirect,
  onRefresh,
}: {
  publishable: boolean;
  canPublish: boolean;
  roleLoading?: boolean;
  isPreparing?: boolean;
  isPublishing: boolean;
  isRefreshing: boolean;
  onOpenMessageDialog: () => void;
  onPublishDirect: () => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("PublicationReview");
  const busy = isPublishing || isPreparing;
  const publishDisabled = !canPublish || !publishable || busy;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        className="h-12 min-w-0 flex-1"
        size="lg"
        disabled={publishDisabled}
        onClick={onOpenMessageDialog}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <MessageSquareText className="size-4" />}
        {isPublishing ? t("publishing") : isPreparing ? t("preparing") : t("publishWithMessage")}
      </Button>
      <Button
        className="size-12"
        size="icon-lg"
        variant="secondary"
        disabled={publishDisabled}
        onClick={onPublishDirect}
        aria-label={t("publishWithout")}
        title={t("publishWithout")}
      >
        <Send className="size-4" />
      </Button>
      <Button
        className="size-12"
        size="icon-lg"
        variant="secondary"
        onClick={onRefresh}
        disabled={isRefreshing}
        aria-label={t("refresh")}
        title={t("refresh")}
      >
        <RefreshCw className={cn("size-4", isRefreshing && "animate-spin")} />
      </Button>
      {!canPublish && !roleLoading && (
        <p className="text-muted-foreground w-full text-xs">{t("adminsOnly")}</p>
      )}
    </div>
  );
}

function PublishMessageDialog({
  open,
  onOpenChange,
  message,
  setMessage,
  isPublishing,
  isPreparing,
  onPublish,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: string;
  setMessage: (message: string) => void;
  isPublishing: boolean;
  isPreparing: boolean;
  onPublish: () => void;
}) {
  const t = useTranslations("PublicationReview");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("publishDialogTitle")}</DialogTitle>
          <DialogDescription>
            {t("dialogDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor="publication-message" className="text-sm font-medium">
            {t("versionMessage")}
          </label>
          <Textarea
            id="publication-message"
            value={message}
            maxLength={500}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={t("messagePlaceholder")}
            className="min-h-32"
          />
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={isPublishing}
          >
            {t("cancel")}
          </Button>
          <Button type="button" onClick={onPublish} disabled={isPublishing || isPreparing}>
            {isPreparing ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            {isPublishing ? t("publishingEllipsis") : isPreparing ? t("preparingEllipsis") : t("publish")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HeroStat({
  label,
  loading,
  tone,
  children,
}: {
  label: string;
  loading: boolean;
  tone?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-0.5">
      <p className="text-foreground/60 text-[11px] tracking-[0.14em] uppercase">
        {label}
      </p>
      <SkeletonReveal
        loading={loading}
        skeleton={<Skeleton className="mt-1 h-7 w-10 rounded-xs" />}
      >
        <p className={cn("text-foreground text-2xl font-semibold", tone)}>
          {children}
        </p>
      </SkeletonReveal>
    </div>
  );
}
