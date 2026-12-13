import { Clock3, History } from "lucide-react";
import { SkeletonReveal, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { useTranslations } from "next-intl";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DisclosurePill } from "@/components/ui/disclosure-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/utils";
import { Counts } from "./publication-review-diff";
import { isWaitingForServerRestart, type PublicationHistoryItem } from "@/lib/server-publication-state";

export function PendingPublicationNotice({
  item,
}: {
  item: PublicationHistoryItem;
}) {
  const t = useTranslations("PublicationHistory");
  return (
    <section className="bg-status-warning/10 flex flex-wrap items-center justify-between gap-4 rounded-[28px] p-5 text-status-warning">
      <div className="flex min-w-0 items-start gap-3">
        <span className="bg-status-warning/15 flex size-10 shrink-0 items-center justify-center rounded-full">
          <Clock3 className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">
            {isWaitingForServerRestart(item.delivery)
              ? t("waitingRestartTitle")
              : t("pendingTitle")}
          </p>
          <p className="mt-1 text-sm text-foreground/70">
            {isWaitingForServerRestart(item.delivery)
              ? t("restartBody")
              : t("pendingBody", { actor: item.actor.displayName, status: deliveryLabel(t, item.delivery?.status).toLowerCase() })}
          </p>
        </div>
      </div>
      <span className="bg-status-warning/15 rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase">
        {isWaitingForServerRestart(item.delivery)
          ? t("restartRequired")
          : t("pending")}
      </span>
    </section>
  );
}

/** The newest applied publication is live. */
export function liveHistoryIndex(items: readonly PublicationHistoryItem[]): number {
  return items.findIndex((item) => item.delivery?.status === "applied");
}

export function PublicationHistoryPanel({
  items,
  isLoading,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  onRetry,
  retrying,
}: {
  items: PublicationHistoryItem[];
  isLoading: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onFetchNextPage: () => void;
  onRetry: (publicationId: string) => void;
  retrying: boolean;
}) {
  const t = useTranslations("PublicationHistory");
  const liveIndex = liveHistoryIndex(items);
  const count = items.length ? (hasNextPage ? t("countMore", { count: items.length }) : t("count", { count: items.length })) : null;
  return (
    <DisclosurePill
      className="glass bg-background/40 rounded-[28px]"
      triggerClassName="text-foreground hover:bg-white/[0.04] rounded-[28px] bg-transparent px-4 py-4 text-base sm:px-5"
      label={
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
            <History aria-hidden className="size-3.5" />
          </span>
          <span className="font-semibold">{t("history")}</span>
          {count ? <span className="text-muted-foreground truncate text-sm font-normal">· {count}</span> : null}
          {items[0]?.publicationId ? (
            <span className="bg-surface-raised ml-auto hidden rounded-full px-2.5 py-1 font-mono text-xs font-medium sm:inline">
              {shortPublicationId(items[0].publicationId)}
            </span>
          ) : null}
        </span>
      }
    >
      <div className="px-4 pt-3 pb-4 sm:px-5 sm:pb-5">
        <SkeletonReveal
          loading={isLoading}
          skeleton={
            <div className="space-y-2">
              <Skeleton className="h-16 rounded-2xl" />
              <Skeleton className="h-16 rounded-2xl" />
            </div>
          }
        >
          {items.length ? (
            <div>
              {items.map((item, index) => (
                <HistoryRow
                  key={
                    item.publicationId ??
                    `${item.publishedAt}:${item.actor.displayName}`
                  }
                  item={item}
                  live={index === liveIndex}
                  terminal={index === items.length - 1}
                  onRetry={onRetry}
                  retrying={retrying}
                />
              ))}
              {hasNextPage && (
                <div className="pt-4 text-center">
                  <Button
                    variant="secondary"
                    disabled={isFetchingNextPage}
                    onClick={onFetchNextPage}
                  >
                    {isFetchingNextPage ? t("loading") : t("showOlder")}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={History}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              className="rounded-md bg-surface/80 py-12"
            />
          )}
        </SkeletonReveal>
      </div>
    </DisclosurePill>
  );
}

function HistoryRow({
  item,
  live,
  terminal,
  onRetry,
  retrying,
}: {
  item: PublicationHistoryItem;
  live: boolean;
  terminal: boolean;
  onRetry: (publicationId: string) => void;
  retrying: boolean;
}) {
  const t = useTranslations("PublicationHistory");
  const locale = useFormatLocale();
  const publicationId = item.publicationId;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(item.publishedAt));

  return (
    <div className={cn("relative flex min-w-0 gap-4 rounded-sm px-3 py-4", live && "bg-primary/5")}>
      {!terminal && (
        // Extend the line through the next row’s padding to its dot.
        <span className="bg-border-strong absolute top-9 bottom-[-22px] left-[19px] w-0.5" />
      )}
      <span
        className={cn(
          "relative z-10 mt-1.5 size-3.5 shrink-0 rounded-full ring-4 ring-background",
          deliveryTone(item.delivery?.status, live),
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <p className="text-sm font-semibold">{date}</p>
            </div>
            <p
              className={cn(
                "mt-1 line-clamp-2 min-w-0 text-sm break-words",
                item.message ? "text-foreground" : "text-muted-foreground italic",
              )}
            >
              {item.message || t("noMessage")}
            </p>
            <p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              <span>{item.actor.displayName}</span>
              <span className="bg-surface-raised rounded-full px-2 py-0.5 font-mono">
                {shortPublicationId(publicationId)}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Counts counts={item.counts} />
            {isWaitingForServerRestart(item.delivery) ? (
              <span className="text-status-warning text-sm">{t("restartRequired")}</span>
            ) : (
              <StatusPill status={item.delivery?.status} live={live} />
            )}
            {item.delivery?.status === "failed" &&
              item.retryable &&
              publicationId && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={retrying}
                  onClick={() => void onRetry(publicationId)}
                >
                  {t("retryDelivery")}
                </Button>
              )}
          </div>
        </div>
        {item.delivery?.status === "failed" &&
        item.delivery.lastError?.message ? (
          <p className="text-destructive-text mt-1 max-w-xl text-sm">
            {item.delivery.lastError.message}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function shortPublicationId(publicationId: string | undefined) {
  return publicationId ? publicationId.slice(0, 8) : "—";
}

function deliveryTone(status: string | undefined, live: boolean) {
  if (status === "applied") return live ? "bg-status-online" : "bg-muted-foreground";
  if (status === "failed") return "bg-destructive";
  if (status === "pending" || status === "delivering" || status === "staged") {
    return "bg-status-warning";
  }
  return "bg-muted-foreground";
}

function StatusPill({ status, live }: { status?: string; live: boolean }) {
  const t = useTranslations("PublicationHistory");
  const isLive = status === "applied" && live;
  return <Badge tone={isLive ? "success" : undefined}><TextSwap variant="soft" value={isLive ? t("live") : deliveryLabel(t, status)} /></Badge>;
}

function deliveryLabel(t: ReturnType<typeof useTranslations<"PublicationHistory">>, status?: string) {
  if (status === "applied") return t("status.applied");
  if (status === "failed") return t("status.failed");
  if (status === "superseded") return t("status.superseded");
  if (status === "pending") return t("status.pending");
  if (
    status === "delivering" ||
    status === "staged" ||
    status === "delivered"
  ) {
    return t("status.delivering");
  }
  return t("status.notDelivered");
}
