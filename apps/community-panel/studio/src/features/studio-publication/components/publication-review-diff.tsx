"use client";

import { Collapsible, NumberSubtle, Presence, SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  PackageOpen,
  ExternalLink,
  FileText,
  FolderOpen,
  Folder,
} from "lucide-react";
import type { PublicationChange, PublicationChangeGroup } from "@apeyron-engineering/shared-types";
import type { PublicationReviewResponse } from "@/lib/server-publication-state";
import { DisclosurePill } from "@/components/ui/disclosure-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "@/components/navigation/guarded-link";
import type { ExtensionInstallationView } from "@apeyron-engineering/shared-types/extensions";
import { extensionRestartNotice, publicationAdvisoryNotices } from "./publication-review-advisories";
import type { PublicationReviewT } from "./publication-review-status";
import { flowBookNodeHref } from "@/features/authoring-kernel/public";
import { cn } from "@/components/ui/utils";
import { extensionAvailabilityMessage, isExtensionAvailabilityDiagnostic } from "@/lib/extension-availability-message";

export type PublicationCounts = {
  added: number;
  modified: number;
  removed: number;
};

export function DiffPanel({ data }: Readonly<{ data: PublicationReviewResponse | null }>) {
  const t = useTranslations("PublicationReview");
  return (
    <ReviewPanel
      title={t("changesTitle")}
      action={
        <SkeletonReveal loading={!data} skeleton={<Skeleton className="h-6 w-28 rounded-full" />}>
          {data ? <Counts counts={data.diff.counts} /> : null}
        </SkeletonReveal>
      }
      className="min-w-0"
    >
      <SkeletonReveal loading={!data} skeleton={<DiffRowsSkeleton />}>
        {data ? <DiffBody data={data} /> : null}
      </SkeletonReveal>
    </ReviewPanel>
  );
}

function DiffBody({ data }: Readonly<{ data: PublicationReviewResponse }>) {
  const t = useTranslations("PublicationReview");
  if (data.diff.groups.length) {
    return (
      <div className="space-y-3">
        {data.diff.groups.map((group) => (
          <ChangeGroup key={group.id} group={group} />
        ))}
      </div>
    );
  }
  if (data.presentationChanged) {
    return (
      <EmptyState
        icon={PackageOpen}
        title={t("packReadyTitle")}
        description={t("packReadyDescription")}
        className="rounded-lg bg-surface/80 py-14"
      />
    );
  }
  return (
    <EmptyState
      icon={Check}
      title={t("noChangesTitle")}
      description={t("noChangesDescription")}
      className="rounded-lg bg-surface/80 py-14"
    />
  );
}

function DiffRowsSkeleton() {
  const t = useTranslations("PublicationReview");
  return (
    <div aria-busy="true" className="space-y-3">
      <span className="sr-only">{t("preparingSr")}</span>
      {["w-40", "w-56", "w-32"].map((width) => (
        <div key={width} className="bg-surface/80 flex items-center gap-3 rounded-2xl px-3 py-3 sm:px-4">
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <Skeleton className={cn("h-4 max-w-full rounded-xs", width)} />
          <Skeleton className="ml-auto h-6 w-24 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

export function PublicationWarnings({
  data,
  serverId,
  installation,
}: Readonly<{
  data: PublicationReviewResponse | null;
  serverId: string;
  installation?: ExtensionInstallationView;
}>) {
  const t = useTranslations("PublicationReview");
  const blockers = data ? publicationBlockers(data, serverId, t) : [];
  const notices = !data
    ? []
    : [
        data.capabilityPreflight?.status === "unknown"
          ? {
              key: "capability:unknown",
              title: t("notices.capabilityUnknown.title"),
              message: t("notices.capabilityUnknown.message"),
            }
          : null,
        extensionRestartNotice(installation, t),
        ...publicationAdvisoryNotices(data.advisories, t),
      ].filter((notice) => notice !== null);

  return (
    <Presence show={blockers.length > 0 || notices.length > 0}>
      <div className="space-y-2">
        {blockers.length ? <BlockedNotice blockers={blockers} /> : null}
        {notices.map((notice) => (
          <Notice key={notice.key} title={notice.title} message={notice.message} />
        ))}
      </div>
    </Presence>
  );
}

export interface PublicationBlocker {
  key: string;
  message: string;
  location?: PublicationDiagnosticLocation | null;
}

export function publicationBlockers(
  data: Pick<PublicationReviewResponse, "diagnostics" | "capabilityPreflight">,
  serverId: string,
  t: PublicationReviewT,
): PublicationBlocker[] {
  const blockers: PublicationBlocker[] = groupPublicationDiagnostics(data.diagnostics).flatMap((group) => {
    const diagnostic = group.diagnostics[0];
    if (!diagnostic) return [];
    const grouped = group.diagnostics.length > 1;
    const address = publicationDiagnosticAddress(diagnostic);
    return [
      {
        key: group.key,
        message: grouped
          ? t("pageProblems", {
              page: address.pageLabel ?? address.pageId ?? t("pageSelected"),
              count: group.diagnostics.length,
            })
          : extensionAvailabilityMessage(diagnostic, t),
        location: publicationDiagnosticLocation(serverId, diagnostic, { pageOnly: grouped, t }),
      },
    ];
  });
  if (data.capabilityPreflight?.status === "missing_capabilities") {
    blockers.push({
      key: "capability:missing",
      message: t("serverIncompatible", {
        reason: data.capabilityPreflight.missingCapabilities[0]?.message ?? t("capabilityMissing"),
      }),
    });
  }
  return blockers;
}

export function ReviewPanel({
  title,
  icon: Icon,
  action,
  children,
  className,
}: Readonly<{
  title: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}>) {
  return (
    <section className={cn("glass rounded-[28px] p-4 sm:p-5", className)}>
      <header className="mb-4 flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
              <Icon className="size-3.5" />
            </span>
          )}
          <h2 className="truncate text-base font-semibold">{title}</h2>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function Counts({ counts }: Readonly<{ counts: PublicationCounts }>) {
  return (
    <div className="flex items-center gap-2">
      <Count kind="added" value={counts.added} tone="text-status-online" />
      <Count kind="modified" value={counts.modified} tone="text-status-warning" />
      <Count kind="removed" value={counts.removed} tone="text-destructive-text" />
    </div>
  );
}

export function ChangeGroup({ group }: Readonly<{ group: PublicationChangeGroup }>) {
  const t = useTranslations("PublicationReview");
  const groupLabel = t.has(`groups.${group.id}`) ? t(`groups.${group.id}`) : group.label;
  const [open, setOpen] = useState(true);
  const bodyId = `publication-group-${slugId(group.id)}`;

  return (
    <section className="min-w-0 rounded-2xl bg-surface/80">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-3 text-left font-medium transition-colors hover:bg-surface-raised/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4"
      >
        <span className="bg-surface-raised text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-full">
          <ChevronRight
            className={cn(
              "size-4 transition-transform duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
              open && "rotate-90",
            )}
          />
        </span>
        <span className="min-w-0 flex-1 truncate">{groupLabel}</span>
        <Counts counts={group.counts} />
      </button>
      <Collapsible open={open} id={bodyId}>
        <ul aria-label={groupLabel} className="ml-6 mr-2 pb-3 sm:ml-7 sm:mr-3">
          {group.changes.map((change) => (
            <ChangeSummary key={`${change.type}:${change.key}`} change={change} />
          ))}
        </ul>
      </Collapsible>
    </section>
  );
}

function BlockedNotice({ blockers }: Readonly<{ blockers: PublicationBlocker[] }>) {
  const t = useTranslations("PublicationReview");
  return (
    <DisclosurePill
      defaultOpen={blockers.length === 1}
      className="bg-destructive/10 text-destructive-text rounded-md text-sm"
      triggerClassName="text-destructive-text hover:bg-destructive/5 rounded-md bg-transparent px-5 py-4"
      label={
        <span className="flex items-center gap-2">
          <AlertTriangle aria-hidden className="size-4" />
          {t("blocked")}
          {blockers.length > 1 ? (
            <span className="font-normal opacity-70">{t("problemCount", { count: blockers.length })}</span>
          ) : null}
        </span>
      }
    >
      <ul aria-label={t("problemsToFix")} className="divide-destructive/[0.07] divide-y px-5 pb-2">
        {blockers.map((blocker) => (
          <li key={blocker.key} className="flex min-h-12 items-center gap-4 py-3">
            <span className="min-w-0 flex-1">{blocker.message}</span>
            {blocker.location?.href ? (
              <Link
                className="bg-destructive/15 hover:bg-destructive/25 focus-visible:ring-destructive/50 inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
                href={blocker.location.href}
                aria-label={t("open", { label: blocker.location.label })}
                title={t("open", { label: blocker.location.label })}
              >
                <ExternalLink className="size-3.5" />
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </DisclosurePill>
  );
}

function Notice({ title, message }: Readonly<{ title: string; message: string }>) {
  return (
    <div className="bg-surface/80 text-muted-foreground rounded-md p-4 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="size-4" />
        {title}
      </p>
      <p className="mt-1">{message}</p>
    </div>
  );
}

type PublicationDiagnostic = PublicationReviewResponse["diagnostics"][number];

interface PublicationDiagnosticLocation {
  label: string;
  href?: string;
}

interface PublicationDiagnosticAddress {
  pageId?: string;
  pageLabel?: string;
  nodeId?: string;
  nodeLabel?: string;
  ownerLabel?: string;
  field?: string;
}

interface PublicationDiagnosticGroup {
  key: string;
  pageId?: string;
  diagnostics: PublicationDiagnostic[];
}

export function groupPublicationDiagnostics(diagnostics: PublicationDiagnostic[]): PublicationDiagnosticGroup[] {
  const grouped = new Map<string, PublicationDiagnosticGroup>();
  diagnostics.forEach((diagnostic, index) => {
    const pageId = publicationDiagnosticAddress(diagnostic).pageId;
    const key =
      pageId && !isExtensionAvailabilityDiagnostic(diagnostic.code)
        ? `page:${pageId}`
        : `diagnostic:${diagnostic.code}:${diagnostic.path}:${index}`;
    const current = grouped.get(key);
    if (current) current.diagnostics.push(diagnostic);
    else grouped.set(key, { key, pageId, diagnostics: [diagnostic] });
  });
  return [...grouped.values()];
}

function publicationDiagnosticAddress(diagnostic: PublicationDiagnostic): PublicationDiagnosticAddress {
  const details = diagnostic.details ?? {};
  const path = diagnostic.path.split(".");
  const pageIndex = path.indexOf("pages");
  const nodeIndex = path.indexOf("nodes");
  const owner = detailRecord(details, "owner");
  return {
    pageId:
      stringDetail(details, "sourcePageId") ??
      stringDetail(details, "pageId") ??
      (pageIndex >= 0 ? path[pageIndex + 1] : undefined),
    pageLabel: stringDetail(details, "sourcePageLabel") ?? stringDetail(details, "pageLabel"),
    nodeId:
      stringDetail(details, "sourceNodeId") ??
      stringDetail(details, "nodeId") ??
      (nodeIndex >= 0 ? path[nodeIndex + 1] : undefined),
    nodeLabel:
      stringDetail(details, "sourceNodeLabel") ??
      stringDetail(details, "nodeLabel") ??
      stringDetail(details, "ownerLabel"),
    ownerLabel:
      stringDetail(details, "resourceLabel") ??
      stringDetail(details, "entityLabel") ??
      stringDetail(owner, "label") ??
      stringDetail(owner, "key"),
    field: stringDetail(details, "configKey") ?? stringDetail(details, "field") ?? diagnosticField(path, nodeIndex),
  };
}

export function publicationDiagnosticLocation(
  serverId: string,
  diagnostic: PublicationDiagnostic,
  options: { pageOnly?: boolean; t: PublicationReviewT },
): PublicationDiagnosticLocation | null {
  const { t } = options;
  const address = publicationDiagnosticAddress(diagnostic);
  const { pageId, pageLabel, nodeId, nodeLabel, ownerLabel, field } = address;

  if (!pageId && !nodeId && !ownerLabel && !diagnostic.path) return null;

  const pageNodeId = options.pageOnly ? undefined : nodeId;
  const flowBookLocation = diagnostic.code.startsWith("flow-book") ? t("location.flowBook") : null;
  const locationParts = [
    ownerLabel ? t("location.resource", { name: ownerLabel }) : null,
    pageId || pageLabel ? t("location.flowBookPage", { name: pageLabel ?? pageId ?? "" }) : flowBookLocation,
    !options.pageOnly && (nodeId || nodeLabel) ? t("location.node", { name: nodeLabel ?? nodeId ?? "" }) : null,
    !options.pageOnly && field ? t("location.field", { name: field }) : null,
  ].filter((part): part is string => !!part);

  return {
    label: locationParts.join(" · ") || diagnostic.path,
    href: pageId ? flowBookNodeHref(`/workspace/servers/${serverId}/studio/flow`, pageId, null, pageNodeId) : undefined,
  };
}

function stringDetail(details: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = details?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function detailRecord(details: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = details[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function diagnosticField(path: string[], nodeIndex: number): string | undefined {
  if (nodeIndex < 0) return undefined;
  const field = path.slice(nodeIndex + 2).filter((part) => part !== "config");
  return field.length ? field.join(".") : undefined;
}

function ChangeSummary({ change }: Readonly<{ change: PublicationChange }>) {
  const t = useTranslations("PublicationReview");
  const categoryKey = `categories.${change.category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
  const categoryText = t.has(categoryKey as never) ? t(categoryKey as never) : change.category;
  const [open, setOpen] = useState(true);
  const childrenId = useId();
  const children = change.category === "Page" ? [] : (change.children ?? []);
  const hasChildren = children.length > 0;
  const tone = changeTone(change.type);
  const counts = publicationChangeCounts(change);
  const FolderIcon = open ? FolderOpen : Folder;
  const Icon = hasChildren ? FolderIcon : FileText;
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">
        {hasChildren ? (
          <ChevronRight aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        ) : (
          <span className={cn("size-1.5 rounded-full", tone.dot)} />
        )}
      </span>
      <Icon aria-hidden className={cn("size-4 shrink-0", tone.text)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={change.label}>
          {change.label}
        </span>
        {change.category !== change.label ? (
          <span className="text-muted-foreground block truncate text-xs">{categoryText}</span>
        ) : null}
      </span>
      <Counts counts={counts} />
    </>
  );
  const rowClass =
    "relative flex min-h-14 w-full min-w-0 items-center gap-2 rounded-xs px-2 py-2 text-left transition-colors hover:bg-surface-raised/60 sm:gap-3";

  return (
    <li className="relative min-w-0 pl-4 before:absolute before:bottom-0 before:left-0 before:top-0 before:border-l before:border-border last:before:bottom-auto last:before:h-7 after:absolute after:left-0 after:top-7 after:w-4 after:border-t after:border-border sm:pl-5 sm:after:w-5">
      {hasChildren ? (
        <button
          type="button"
          aria-label={change.label}
          aria-expanded={open}
          aria-controls={childrenId}
          onClick={() => setOpen(!open)}
          className={cn(
            rowClass,
            "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
      {hasChildren ? (
        <Collapsible open={open}>
          <ul id={childrenId} aria-label={change.label} className="ml-4">
            {children.map((child) => (
              <ChangeSummary key={`${child.type}:${child.key}`} change={child} />
            ))}
          </ul>
        </Collapsible>
      ) : null}
    </li>
  );
}

function changeTone(type: PublicationChange["type"]) {
  if (type === "added") {
    return {
      text: "text-status-online",
      dot: "bg-status-online",
    };
  }
  if (type === "removed") {
    return {
      text: "text-destructive-text",
      dot: "bg-destructive",
    };
  }
  return {
    text: "text-status-warning",
    dot: "bg-status-warning",
  };
}

export function publicationChangeCounts(change: PublicationChange): PublicationCounts {
  const counts: PublicationCounts = { added: 0, modified: 0, removed: 0 };
  if (change.counted !== false) counts[change.type] += 1;
  for (const child of change.children ?? []) {
    const childCounts = publicationChangeCounts(child);
    counts.added += childCounts.added;
    counts.modified += childCounts.modified;
    counts.removed += childCounts.removed;
  }
  return counts;
}

function slugId(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "-");
}

function Count({
  value,
  tone,
  kind,
}: Readonly<{ value: number; tone: string; kind: "added" | "modified" | "removed" }>) {
  const t = useTranslations("PublicationReview");
  return (
    <span className={cn("bg-surface-raised rounded-full px-2.5 py-1 text-xs", tone)}>
      <strong aria-label={t(`countAria.${kind}`, { value })}>
        <NumberSubtle value={value} />
      </strong>
    </span>
  );
}

/** @public */
export function DiffPanelSkeleton() {
  const t = useTranslations("PublicationReview");
  return (
    <ReviewPanel title={t("changesTitle")} action={<Skeleton className="h-6 w-28 rounded-full" />} className="min-w-0">
      <DiffRowsSkeleton />
    </ReviewPanel>
  );
}
