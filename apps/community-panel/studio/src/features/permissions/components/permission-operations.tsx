"use client";

import type {
  PermissionOperationView,
  PermissionProviderState,
  PermissionRole,
} from "@apeyron-engineering/shared-types";
import {
  CheckCircle2,
  RefreshCw,
  ServerCog,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PermissionConflictResolver } from "./permission-conflict-resolver";

interface PermissionEngineView {
  name: string;
  version: string | null;
  state: PermissionProviderState;
  requiredApiVersion: string;
  reason: string | null;
}

export function PermissionOperations({
  importDecision,
  conflicts,
  roles = [],
  repairRequired,
  operation,
  dirty,
  provider,
  providerObserved,
  canRefresh = false,
  busy = false,
  onAcceptImport,
  onDeclineImport,
  onResolveConflict,
  onRepair,
  onRetry,
  onRefresh,
}: {
  importDecision: "unanswered" | "accepted" | "declined";
  conflicts: Array<Record<string, unknown>>;
  roles?: PermissionRole[];
  repairRequired: boolean;
  operation?: PermissionOperationView | null;
  dirty: boolean;
  provider: PermissionEngineView;
  providerObserved: boolean;
  canRefresh?: boolean;
  busy?: boolean;
  onAcceptImport: () => void;
  onDeclineImport: () => void;
  onResolveConflict: (
    kind: string,
    id: string,
    choice: "draft" | "provider",
  ) => void;
  onRepair: () => void;
  onRetry: (kind: PermissionOperationView["kind"]) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("PermissionOperations");
  return (
    <div className="grid gap-4">
      <PermissionEngineStatus
        provider={provider}
        canRefresh={canRefresh}
        busy={busy}
        onRefresh={onRefresh}
      />
      {importDecision === "unanswered" && compatible(provider.state) && (
        <section className="rounded-[28px] bg-surface p-5 sm:p-7">
          <div className="flex items-start gap-4">
            <CheckCircle2 className="text-primary mt-1 size-6 shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold">{t("foundTitle")}</h2>
              <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
                {t("foundBody")}
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button type="button" onClick={onAcceptImport}>
                  {t("import")}
                </Button>
                <Button type="button" variant="secondary" onClick={onDeclineImport}>
                  {t("notNow")}
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}
      {importDecision === "declined" && compatible(provider.state) && (
        <section className="rounded-[28px] bg-surface p-5 sm:p-7">
          <h2 className="font-semibold">{t("availableTitle")}</h2>
          <p className="text-muted-foreground mt-2 text-sm">
            {t("availableBody")}
          </p>
          <Button
            type="button"
            className="mt-4"
            variant="secondary"
            onClick={onAcceptImport}
          >
            {t("import")}
          </Button>
        </section>
      )}
      {importDecision === "accepted" &&
        !providerObserved &&
        !repairRequired &&
        !operation &&
        compatible(provider.state) && (
          <section className="rounded-[28px] bg-surface p-5 sm:p-7">
            <h2 className="font-semibold">{t("neverSyncedTitle")}</h2>
            <p className="text-muted-foreground mt-2 max-w-2xl text-sm">
              {t("neverSyncedBody")}
            </p>
            <Button type="button" className="mt-4" onClick={onAcceptImport}>
              {t("syncFromServer")}
            </Button>
          </section>
        )}
      {conflicts.length > 0 && (
        <PermissionConflictResolver
          conflicts={conflicts}
          roles={roles}
          dirty={dirty}
          onResolve={onResolveConflict}
        />
      )}
      {repairRequired && (
        <section className="rounded-[28px] border border-destructive/25 bg-surface p-5 sm:p-7">
          <h2 className="font-semibold">{t("repairTitle")}</h2>
          <p className="text-muted-foreground mt-2 text-sm">
            {t("repairBody")}
          </p>
          <Button type="button" className="mt-4" onClick={onRepair}>
            {t("repair")}
          </Button>
        </section>
      )}
      {operation && (
        <PermissionOperationCard
          operation={operation}
          onRetry={() => onRetry(operation.kind)}
        />
      )}
      {importDecision === "accepted" &&
        providerObserved &&
        conflicts.length === 0 &&
        !repairRequired &&
        !operation &&
        compatible(provider.state) && (
          <section className="flex min-h-56 flex-col items-center justify-center rounded-[28px] bg-surface p-8 text-center">
            <CheckCircle2 className="text-status-online size-7" />
            <h2 className="mt-4 font-semibold">{t("inSyncTitle")}</h2>
            <p className="text-muted-foreground mt-2 max-w-md text-sm">
              {t("inSyncBody")}
            </p>
          </section>
        )}
    </div>
  );
}

function PermissionEngineStatus({
  provider,
  canRefresh,
  busy,
  onRefresh,
}: {
  provider: PermissionEngineView;
  canRefresh: boolean;
  busy: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("PermissionOperations");
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-surface p-5 sm:p-7">
      <div className="flex items-start gap-3">
        <ServerCog className="text-primary mt-0.5 size-5 shrink-0" />
        <div>
          <h2 className="font-semibold">{t("engineTitle")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {engineLabel(provider, t)}
          </p>
          {provider.reason && (
            <p className="text-muted-foreground mt-2 max-w-2xl text-xs">
              {provider.reason}
            </p>
          )}
          {provider.state === "incompatible" && (
            <p className="text-muted-foreground mt-1 text-xs">
              {t("requiredApi", { version: provider.requiredApiVersion })}
            </p>
          )}
        </div>
      </div>
      {canRefresh && (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onRefresh}
        >
          <RefreshCw /> {t("refresh")}
        </Button>
      )}
    </section>
  );
}

function engineLabel(
  provider: PermissionEngineView,
  t: ReturnType<typeof useTranslations<"PermissionOperations">>,
): string {
  if (provider.state === "absent") return t("noEngine");
  const identity = `${provider.name}${provider.version ? ` ${provider.version}` : ""}`;
  if (provider.state === "incompatible") return t("engineIncompatible", { identity });
  if (provider.state === "unavailable") return t("engineUnavailable", { identity });
  return t("engineConnected", { identity });
}

function compatible(state: PermissionProviderState): boolean {
  return state === "operator_compatible" || state === "provisioned_compatible";
}
function PermissionOperationCard({
  operation,
  onRetry,
}: {
  operation: PermissionOperationView;
  onRetry: () => void;
}) {
  const t = useTranslations("PermissionOperations");
  const failed = operation.status === "failed";
  const percentage = operation.total
    ? Math.min(100, (operation.processed / operation.total) * 100)
    : 8;
  return (
    <section
      className="rounded-[28px] bg-surface p-5 sm:p-7"
      aria-live="polite"
    >
      <div className="flex items-start gap-4">
        <RefreshCw
          className={
            failed
              ? "text-destructive-text size-5"
              : "text-status-online size-5 animate-spin"
          }
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">
            {failed ? t("failedTitle") : t("progressTitle")}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("progress", {
              kind: t(`kinds.${operation.kind}`),
              processed: operation.processed,
              total: operation.total ?? "?",
            })}
            {operation.error ? ` · ${operation.error}` : ""}
          </p>
          {failed ? (
            <Button
              type="button"
              className="mt-4"
              variant="secondary"
              onClick={onRetry}
            >
              {t("tryAgain")}
            </Button>
          ) : (
            <>
              <div className="bg-background mt-4 h-2 overflow-hidden rounded-full">
                <div
                  className="bg-status-online h-full rounded-full transition-[width] duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
                  style={{ width: `${percentage}%` }}
                />
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                {t("keepWorking")}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

