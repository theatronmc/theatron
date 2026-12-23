"use client";

import Link from "next/link";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { AlertCircle, type LucideIcon } from "lucide-react";
import {
  IconSwap,
  PageSlide,
  Presence,
  SuccessCheck,
  TextSwap,
  usePrefersReducedMotion,
  useShakeOnRefusal,
} from "@apeyron-engineering/shared-components/motion";
import { Wordmark } from "@/components/brand/wordmark";
import { cn } from "@/components/ui/utils";

/** @public */
export function AuthShell({
  title,
  subtitle,
  status,
  children,
  footer,
  pageKey,
  direction,
}: Readonly<{
  title: string;
  subtitle?: string;
  status?: AuthStatus;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  pageKey?: string;
  direction?: 1 | -1;
}>) {
  return (
    <div className="bg-background flex min-h-screen">
      <main className="flex flex-1 flex-col px-6 py-12 sm:px-10 sm:py-16 lg:px-16">
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
          <Link href="/" aria-label="Theatron" className="self-center">
            <Wordmark height={52} />
          </Link>

          <div data-slot="auth-body" className="flex flex-1 flex-col justify-center gap-8 py-8">
            <div className="flex flex-col items-center gap-4 text-center">
              <Presence show={!!status} initial={false}>
                {status ? <StatusDisc {...status} /> : null}
              </Presence>
              <div className="space-y-1.5">
                <h1 className="text-title-1">
                  <TextSwap variant="soft" value={title} className="[--text-soft-align:center]" />
                </h1>
                <Presence show={!!subtitle} enter="fade" initial={false}>
                  <p className="text-body-lg text-muted-foreground">
                    <TextSwap variant="soft" value={subtitle ?? ""} className="[--text-soft-align:center]" />
                  </p>
                </Presence>
              </div>
            </div>

            <PageSlide
              pageKey={pageKey ?? title}
              direction={direction ?? 1}
              className={cn("animate-rise-in", direction === undefined && "[--page-exit-enabled:0]")}
            >
              <div className="space-y-8">{children}</div>
            </PageSlide>

            <Presence show={!!footer} enter="fade" initial={false}>
              <p className="text-muted-foreground text-center text-sm">{footer}</p>
            </Presence>
          </div>

          <div aria-hidden className="h-[52px] shrink-0" />
        </div>
      </main>

      <AuthAside />
    </div>
  );
}

/** @public */
export type AuthStatus = {
  icon: LucideIcon | "check";
  tone?: "success" | "error" | "info";
  iconClassName?: string;
};

const STATUS_TONES = {
  success: "bg-status-online/15 text-status-online",
  error: "bg-destructive/15 text-destructive-text",
  info: "bg-status-info/15 text-status-info",
} as const;

function StatusDisc({ icon: Icon, tone = "info", iconClassName }: Readonly<AuthStatus>) {
  const iconKey = Icon === "check" ? "check" : (Icon.displayName ?? Icon.name ?? tone);
  return (
    <span
      data-slot="auth-status"
      data-tone={tone}
      className={cn("size-control-lg grid place-items-center rounded-full transition-colors", STATUS_TONES[tone])}
    >
      <IconSwap swapKey={iconKey} className="size-6 [&_svg]:size-6">
        {Icon === "check" ? <SuccessCheck size={24} /> : <Icon className={cn("size-6", iconClassName)} aria-hidden />}
      </IconSwap>
    </span>
  );
}

const subscribeToNothing = () => () => undefined;

function AuthAside() {
  const reduced = usePrefersReducedMotion();
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  const plays = hydrated && !reduced;
  return (
    <aside className="relative m-3 hidden w-1/2 shrink-0 overflow-hidden rounded-[28px] lg:block">
      <video
        key={plays ? "clip" : "poster"}
        className="absolute inset-0 h-full w-full object-cover"
        src={plays ? "/mini-clips/app/auth.mp4" : undefined}
        poster="/mini-clips/app/auth-poster.jpg"
        autoPlay={plays}
        muted
        playsInline
        preload="metadata"
        aria-hidden="true"
        tabIndex={-1}
        disablePictureInPicture
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 mix-blend-soft-light"
        style={{
          background:
            "radial-gradient(120% 80% at 50% 0%, color-mix(in oklch, var(--primary) 24%, transparent), transparent 62%)",
        }}
      />
    </aside>
  );
}

/** @public */
export function AuthAlert({
  children,
  className,
  show = true,
  after,
}: Readonly<{
  children: React.ReactNode;
  className?: string;
  show?: boolean;
  after?: React.ReactNode;
}>) {
  const alertRef = useRef<HTMLDivElement>(null);
  const resolveAlert = useCallback(() => alertRef.current, []);
  useShakeOnRefusal(resolveAlert, typeof children === "string" ? children : "");
  return (
    <Presence show={show}>
      <div className="space-y-2">
        <div
          ref={alertRef}
          className={cn(
            "bg-destructive/10 text-destructive-text flex items-start gap-3 rounded-2xl px-4 py-3",
            className,
          )}
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p role="alert" className="text-sm">
            {children}
          </p>
        </div>
        {after}
      </div>
    </Presence>
  );
}

/** @public */
export function AuthNotice({ children, actions }: Readonly<{ children?: React.ReactNode; actions?: React.ReactNode }>) {
  return (
    <div className="space-y-5 text-center">
      {children && <div className="text-body text-muted-foreground space-y-2">{children}</div>}
      {actions && <div className="flex flex-col gap-2">{actions}</div>}
    </div>
  );
}
