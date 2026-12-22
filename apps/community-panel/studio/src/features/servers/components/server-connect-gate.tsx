"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspaceLinks } from "@/components/navigation/workspace-links";
import Link from "@/components/navigation/guarded-link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AlertTriangle, Clock, Download, Loader2, RefreshCw } from "lucide-react";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useServerLink } from "@/api/server-runtime";
import { IconSwap, NumberSubtle, Presence, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { cn } from "@/components/ui/utils";
import { Button } from "@/components/ui/button";
import { CopyCommand } from "@/components/ui/copy-command";
import { installationLinkView } from "@/features/servers/utils/installation-link-state";
import { useIssueInstallationEnrollmentToken } from "@/features/servers/api/issue-installation-enrollment-token";
import { useServerPluginState } from "@/features/servers/api/get-server-plugin-state";
import {
  formatClock,
  liveCheck,
  readLinkCommand,
  secondsLeft,
  writeLinkCommand,
  type LinkCommand,
} from "@/features/servers/utils/connect-state";

function StepBadge({ n }: Readonly<{ n: number }>) {
  return (
    <span
      className="border-primary/40 text-primary bg-primary/10 flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold"
      aria-hidden
    >
      {n}
    </span>
  );
}

export function ServerConnectGate({ server }: Readonly<{ server: ServerSummary | null }>) {
  const t = useTranslations("ServerConnectGate");
  const links = useWorkspaceLinks();
  const { mutateAsync: issueToken } = useIssueInstallationEnrollmentToken();
  const serverId = server?.id ?? null;
  const serverIdRef = useRef(serverId);
  serverIdRef.current = serverId;
  const [command, setCommand] = useState<LinkCommand | null>(null);
  const [dead, setDead] = useState<{ command: LinkCommand; reason: "expired" | "revoked" | "used" } | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const { data: link } = useServerLink(serverId ?? undefined, { refetchInterval: 5_000 });

  const { data: pluginState } = useServerPluginState(server?.id);
  const download = pluginState?.latestDownload ?? null;
  const mcVersion = pluginState?.installedMinecraftVersion ?? pluginState?.declaredMinecraftVersion ?? null;

  const issue = useCallback(async () => {
    if (!serverId) return;
    setTokenError(null);
    try {
      const data = await issueToken({ serverId });
      if (serverIdRef.current !== serverId) return;
      if (data.serverId !== serverId) return setTokenError(t("wrongServer"));
      if (!data.token) return setTokenError(t("noToken"));
      const issued = { token: data.token, expiresAt: data.expiresAt };
      writeLinkCommand(serverId, issued);
      setCommand(issued);
    } catch (error) {
      if (serverIdRef.current !== serverId) return;
      const message = error instanceof Error ? error.message : t("fetchFailed");
      setTokenError(message);
      toast.error(message);
    }
  }, [issueToken, serverId, t]);

  useEffect(() => {
    setCommand(null);
    setDead(null);
    setTokenError(null);
    if (!serverId) return;
    const kept = readLinkCommand(serverId, Date.now());
    if (kept) setCommand(kept);
    else void issue();
    // Issuing a token in another tab revokes this tab’s previous token.
    const adopt = () => {
      const newer = readLinkCommand(serverId, Date.now());
      setCommand((current) =>
        newer && (!current || Date.parse(newer.expiresAt) > Date.parse(current.expiresAt)) ? newer : current,
      );
    };
    window.addEventListener("storage", adopt);
    return () => window.removeEventListener("storage", adopt);
  }, [serverId, issue]);

  const live = liveCheck(link, command, now);
  const deadReason = live.state === "expired" ? live.reason : null;
  useEffect(() => {
    if (!deadReason || !command) return;
    setDead({ command, reason: deadReason });
    void issue();
  }, [deadReason, command, issue]);

  const stale = !!dead && (!command || command.token === dead.command.token);
  const panel = dead && live.state === "listening" ? ({ state: "expired", reason: dead.reason } as const) : live;
  const shownCommand = stale && dead ? dead.command : command;

  const tokenView = installationLinkView({
    loading: !shownCommand && !tokenError,
    token: shownCommand?.token ?? null,
    error: tokenError,
  });

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-1 items-center justify-center">
      <div className="bg-background/40 flex w-full max-w-3xl flex-col gap-8 rounded-[28px] p-6 sm:p-8">
        <div className="flex flex-col gap-2">
          <span className="text-primary flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
            <span className="relative flex size-2" aria-hidden>
              <span className="bg-status-warning absolute inline-flex size-full animate-ping rounded-full opacity-60" />
              <span className="bg-status-warning relative inline-flex size-2 rounded-full" />
            </span>
            {t("waiting")}
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">
            {server ? t("titleNamed", { name: server.name }) : t("titleAnonymous")}
          </h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="divide-border/50 flex flex-col divide-y">
          <div className="flex gap-4 pb-6">
            <StepBadge n={1} />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <h2 className="text-base font-medium">{t("step1Title")}</h2>
                <p className="text-muted-foreground text-sm">
                  {download
                    ? t("step1Version", { version: download.version, hasMc: String(!!mcVersion), mc: mcVersion ?? "" })
                    : t("step1Pick")}
                </p>
              </div>
              {download ? (
                <Button asChild>
                  <a href={download.jarUrl} download>
                    <Download className="size-4" /> {t("download", { version: download.version })}
                  </a>
                </Button>
              ) : (
                links && (
                  <Button asChild variant="secondary">
                    <Link href={links.plugin}>{t("seeAll")}</Link>
                  </Button>
                )
              )}
            </div>
          </div>

          <div className="flex gap-4 pt-6">
            <StepBadge n={2} />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <h2 className="text-base font-medium">{t("step2Title")}</h2>
                <p className="text-muted-foreground text-sm">{t("step2Body")}</p>
              </div>
              {tokenView.state === "loading" ? (
                <div className="flex items-center gap-2 py-3">
                  <Loader2 className="text-primary size-5 animate-spin" />
                  <span className="text-muted-foreground text-sm">{t("fetchingToken")}</span>
                </div>
              ) : null}
              {tokenView.state === "error" ? (
                <div className="border-destructive/40 bg-destructive/10 flex items-start gap-2 rounded-xs border p-3">
                  <AlertTriangle className="text-destructive-text mt-0.5 size-4 shrink-0" />
                  <span className="text-muted-foreground text-sm">{tokenView.message}</span>
                </div>
              ) : null}
              {tokenView.state !== "loading" && tokenView.state !== "error" ? (
                <>
                  <div
                    className={cn(
                      "transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
                      stale && "pointer-events-none opacity-50",
                    )}
                    aria-disabled={stale}
                  >
                    <CopyCommand command={`/theatron link ${tokenView.token}`} />
                  </div>
                  <div className="text-muted-foreground text-caption flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex items-center gap-1.5">
                      <Clock className="size-3.5" aria-hidden />
                      {/* Animate phase changes without remounting the countdown each second. */}
                      <TextSwap
                        variant="soft"
                        swapKey={stale ? "expired" : "counting"}
                        value={stale ? t("expired") : command && <ExpiresIn seconds={secondsLeft(command, now)} />}
                      />
                    </span>
                    <Presence show={!stale} as="span" enter="fade" initial={false} className="inline-flex">
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto px-0"
                        onClick={() => {
                          setDead(null);
                          void issue();
                        }}
                      >
                        <RefreshCw /> {t("newCommand")}
                      </Button>
                    </Presence>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <LiveCheckPanel
          state={panel}
          name={server?.name ?? ""}
          command={panel.state === "expired" && !stale ? command : null}
          error={panel.state === "expired" && stale ? tokenError : null}
        />

        {links && (
          <p className="text-muted-foreground text-sm">
            {t.rich("launcherPrompt", {
              link: (chunks) => (
                <Button asChild variant="link" size="sm" className="h-auto px-0">
                  <Link href={links.launcher}>{chunks}</Link>
                </Button>
              ),
            })}
          </p>
        )}
      </div>
    </div>
  );
}

function ExpiresIn({ seconds }: Readonly<{ seconds: number }>) {
  const t = useTranslations("ServerConnectGate");
  const clock = formatClock(seconds);
  const [before = "", after = ""] = t("expiresIn", { time: clock }).split(clock);
  return (
    <>
      {before}
      <NumberSubtle value={seconds} format={formatClock} />
      {after}
    </>
  );
}

function LiveCheckPanel({
  state,
  name,
  command,
  error,
}: Readonly<{
  state: ReturnType<typeof liveCheck>;
  name: string;
  command: LinkCommand | null;
  error: string | null;
}>) {
  const t = useTranslations("ServerConnectGate");
  if (state.state === "online") return null;
  let iconKey = "listening";
  let icon: ReactNode = <Loader2 className="text-primary size-5 animate-spin" aria-hidden />;
  let title = t("listeningTitle", { name });
  let body = t("listeningBody");
  let extra: ReactNode = null;
  if (state.state === "answered") {
    title = t("answeredTitle", { name });
    body = t("answeredBody");
  } else if (state.state === "expired") {
    iconKey = "expired";
    icon = <Clock className="text-destructive-text size-5" aria-hidden />;
    title = t(state.reason === "expired" ? "expiredTitle" : "unusableTitle");
    body = t("expiredBody");
    extra = command ? (
      <div className="pt-2">
        <CopyCommand command={`/theatron link ${command.token}`} />
      </div>
    ) : (
      error && <p className="text-destructive-text pt-2 text-sm">{error}</p>
    );
  } else if (state.state === "nothing") {
    iconKey = "nothing";
    icon = <AlertTriangle className="text-status-warning size-5" aria-hidden />;
    title = t("nothingTitle");
    body = t("nothingBody");
    extra = (
      <ul className="text-muted-foreground list-disc space-y-1.5 pt-1 pl-5 text-sm">
        {(["cause1", "cause2", "cause3", "cause4"] as const).map((cause) => (
          <li key={cause}>{t(cause)}</li>
        ))}
      </ul>
    );
  }
  return (
    <div
      className="bg-surface-raised/50 flex items-start gap-4 rounded-[28px] p-4 sm:p-5"
      data-testid={`live-check-${state.state}`}
    >
      <div className="grid size-8 shrink-0 place-items-center">
        <IconSwap swapKey={iconKey}>{icon}</IconSwap>
      </div>
      <div className="min-w-0 flex-1 space-y-1" role="status">
        <p className="text-base font-medium">
          <TextSwap variant="soft" value={title} />
        </p>
        <CrossFade contentKey={state.state} className="space-y-1">
          <p className={cn("text-sm", state.state === "listening" ? "text-shimmer" : "text-muted-foreground")}>
            {body}
          </p>
          {extra}
        </CrossFade>
      </div>
    </div>
  );
}
