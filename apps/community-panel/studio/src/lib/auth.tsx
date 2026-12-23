"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AuthUser, TenantSummary } from "@apeyron-engineering/shared-types";
import { apiFetch, apiRequest } from "./api-transport";

interface Session {
  user: AuthUser;
  tenants: TenantSummary[];
}

async function currentSession(): Promise<Session> {
  const request = { onUnauthorized: "throw" } as const;
  const { sub, email, role } = await apiFetch<{ sub: string; email: string; role: string }>("/auth/me", {}, request);
  const { items } = await apiFetch<{ items: TenantSummary[] }>("/api/tenants", {}, request);
  const [workspace] = items;
  if (items.length !== 1 || !workspace || workspace.active === false) throw new Error("No local workspace");
  return { user: { id: sub, email, role }, tenants: items };
}

function sessionStatus(session: Session | null | undefined) {
  if (session === undefined) return "loading";
  return session ? "authenticated" : "anonymous";
}

function useSession() {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(location.search);
    if (location.pathname === "/login" && !query.has("from") && !query.has("desktop_redirect_uri")) {
      setSession(null);
      return;
    }
    void currentSession().then(
      (current) => {
        if (active) setSession(current);
      },
      () => {
        if (active) setSession(null);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return {
    status: sessionStatus(session),
    user: session?.user ?? null,
    tenants: session?.tenants ?? [],
    activeTenant: session?.tenants[0]?.id ?? null,
    async login(email: string, password: string) {
      await apiRequest(
        "/auth/login",
        { method: "POST", body: JSON.stringify({ email, password }) },
        { onUnauthorized: "throw" },
        true,
      );
      const opened = await currentSession().catch((cause: unknown) => {
        throw new Error("The sign-in succeeded but its session could not be read", { cause });
      });
      setSession(opened);
    },
    async logout() {
      await apiRequest("/auth/logout", { method: "POST", body: "{}" });
      setSession(null);
    },
  };
}

const Auth = createContext<ReturnType<typeof useSession> | null>(null);
export function AuthProvider({ children }: Readonly<{ children: ReactNode }>) {
  const session = useSession();
  return <Auth.Provider value={session}>{children}</Auth.Provider>;
}
export function useAuth() {
  const auth = useContext(Auth);
  if (!auth) throw new Error("Missing session provider");
  return auth;
}
