"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { BrandLoader } from "@/components/brand/brand-loader";
import { DesktopAccess } from "./_components/desktop-access";
import { DesktopOutcome } from "./_components/desktop-outcome";
import { LoginForm } from "./_components/login-form";
import { desktopRequest } from "./_lib/desktop-request";

export default function Login() {
  const { status, user } = useAuth();
  const query = new URLSearchParams(typeof window === "undefined" ? "" : location.search);
  const isDesktop = query.has("launcher") || [...query.keys()].some((key) => key.startsWith("desktop_"));
  const request = desktopRequest(query);
  useEffect(() => {
    if (isDesktop || status !== "authenticated") return;
    const from = new URLSearchParams(location.search).get("from") ?? "";
    const next = new URL(from.startsWith("/workspace") ? from : "/workspace", location.origin);
    location.replace(
      next.origin === location.origin && /^\/workspace(?:\/|$)/.test(next.pathname) ? next.href : "/workspace",
    );
  }, [status, isDesktop]);
  if (status === "loading") return <BrandLoader />;
  if (isDesktop && request && user) return <DesktopAccess request={request} user={user} />;
  if (isDesktop && !request) return <DesktopOutcome sent={query.get("launcher") === "signed-in"} />;
  if (status !== "anonymous") return <BrandLoader />;
  return <LoginForm forLauncher={isDesktop} />;
}
