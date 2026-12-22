import { useTranslations } from "next-intl";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import {
  AlertTriangle,
  Clock3,
  HardDrive,
  PackageOpen,
  RefreshCw,
  Repeat,
  Server,
  type LucideIcon,
} from "lucide-react";
import { PLUGIN_EXACT_TARGETS } from "@apeyron-engineering/shared-types";
import type { ResourcePackBuildView } from "@/features/authoring-kernel/public";
import { Button } from "@/components/ui/button";
import { DisclosurePill } from "@/components/ui/disclosure-pill";
import { formatSize } from "@/lib/format-size";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { cn } from "@/components/ui/utils";

const FACT_TONES = {
  sky: { tile: "bg-tone-sky/[0.07]", chip: "bg-tone-sky/15 text-tone-sky-text" },
  violet: { tile: "bg-tone-violet/[0.07]", chip: "bg-tone-violet/15 text-tone-violet-text" },
  online: { tile: "bg-status-online/[0.07]", chip: "bg-status-online/15 text-status-online" },
  warning: { tile: "bg-status-warning/[0.07]", chip: "bg-status-warning/15 text-status-warning" },
  destructive: { tile: "bg-destructive/[0.07]", chip: "bg-destructive/15 text-destructive-text" },
  muted: { tile: "bg-surface/80", chip: "bg-surface-raised text-muted-foreground" },
} as const;
type FactTone = keyof typeof FACT_TONES;

const BUILD_STATUS: Record<ResourcePackBuildView["status"], string> = {
  pending: "bg-surface-raised text-muted-foreground",
  running: "bg-status-warning/15 text-status-warning",
  succeeded: "bg-status-online/15 text-status-online",
  failed: "bg-destructive/15 text-destructive-text",
  superseded: "bg-surface-raised text-muted-foreground",
};

export function ResourcePackBuildPanel({
  builds,
  isLoading,
  isRetrying,
  onRetry,
}: Readonly<{
  builds: ResourcePackBuildView[];
  isLoading: boolean;
  isRetrying: boolean;
  onRetry: (buildId: string) => void;
}>) {
  const build = builds[0];
  return (
    <Presence show={!isLoading && Boolean(build)}>
      {build ? <ResourcePackBuildSection build={build} isRetrying={isRetrying} onRetry={onRetry} /> : null}
    </Presence>
  );
}

function ResourcePackBuildSection({
  build,
  isRetrying,
  onRetry,
}: Readonly<{
  build: ResourcePackBuildView;
  isRetrying: boolean;
  onRetry: (buildId: string) => void;
}>) {
  const t = useTranslations("ResourcePackBuild");
  const locale = useFormatLocale();
  const statusTone = BUILD_STATUS[build.status];
  const failed = build.status === "failed";

  return (
    <section data-testid="resource-pack-build-status" className="glass bg-background/40 rounded-[28px]">
      <DisclosurePill
        key={failed ? "failed" : "built"}
        defaultOpen={failed}
        triggerClassName="text-foreground hover:bg-white/[0.04] rounded-[28px] bg-transparent px-4 py-4 text-base sm:px-5"
        label={
          <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
              <PackageOpen aria-hidden className="size-3.5" />
            </span>
            <span className="font-semibold">{t("title")}</span>
            <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", statusTone)}>
              {t(`status.${build.status}`)}
            </span>
          </span>
        }
      >
        <div className="space-y-2 px-4 pt-1 pb-4 sm:px-5 sm:pb-5">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <BuildFact icon={Server} tone="sky" label={t("server")} value={targetLabel(build.exactTarget)} />
            <BuildFact
              icon={Repeat}
              tone={attemptTone(build)}
              label={t("attempt")}
              value={t("attemptOf", { count: build.attemptCount, max: build.maxAttempts })}
            />
            {build.artifact ? (
              <BuildFact
                icon={HardDrive}
                tone="violet"
                label={t("size")}
                value={formatSize(build.artifact.sizeBytes, locale)}
              />
            ) : null}
            <BuildFact
              icon={Clock3}
              tone={build.status === "succeeded" ? "online" : "muted"}
              label={build.status === "succeeded" ? t("built") : t("updated")}
              value={new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
                new Date(build.updatedAt),
              )}
            />
          </dl>
          {failed && (
            <div className="bg-destructive/10 text-destructive-text flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
              <p className="flex min-w-0 items-center gap-2">
                <AlertTriangle aria-hidden className="size-4 shrink-0" />
                {build.diagnostics[0]?.message ?? build.failureCode ?? t("buildFailed")}
              </p>
              {/* A pack over the plan's limit fails the same way every time: it needs a smaller pack or a plan. */}
              {build.attemptCount < build.maxAttempts && build.failureCode !== "resource-pack.plan-size" && (
                <Button variant="secondary" size="sm" disabled={isRetrying} onClick={() => onRetry(build.id)}>
                  <RefreshCw className={cn("size-4", isRetrying && "animate-spin")} />
                  {t("retry")}
                </Button>
              )}
            </div>
          )}
        </div>
      </DisclosurePill>
    </section>
  );
}

function BuildFact({
  icon: Icon,
  tone,
  label,
  value,
}: Readonly<{
  icon: LucideIcon;
  tone: FactTone;
  label: string;
  value: string;
}>) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3 rounded-2xl px-4 py-3", FACT_TONES[tone].tile)}>
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", FACT_TONES[tone].chip)}>
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-foreground/60 text-[11px] tracking-[0.14em] uppercase">{label}</dt>
        <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums">{value}</dd>
      </div>
    </div>
  );
}

function attemptTone(build: Pick<ResourcePackBuildView, "status" | "attemptCount" | "maxAttempts">): FactTone {
  if (build.status === "failed" && build.attemptCount >= build.maxAttempts) return "destructive";
  return build.attemptCount > 1 ? "warning" : "online";
}

function targetLabel(target: string): string {
  const version = PLUGIN_EXACT_TARGETS.find((lane) => lane.name === target)?.minecraftVersion;
  return version ? `Paper ${version}` : target;
}
