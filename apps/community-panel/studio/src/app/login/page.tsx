"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { SourceLink } from "@/app/source-link";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function Login() {
  const { login, status } = useAuth();
  const t = useTranslations("Common");
  const errors = useTranslations("AuthErrors");
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  useEffect(() => {
    if (status !== "authenticated") return;
    const from = new URLSearchParams(location.search).get("from") ?? "";
    const next = new URL(from.startsWith("/workspace") ? from : "/workspace", location.origin);
    location.replace(next.origin === location.origin && /^\/workspace(?:\/|$)/.test(next.pathname) ? next.href : "/workspace");
  }, [status]);
  if (status !== "anonymous") return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setState("pending");
    try {
      await login(String(fields.get("email")), String(fields.get("password")));
    } catch {
      setState("failed");
    }
  }
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <form className="bg-surface w-full max-w-sm space-y-5 rounded-3xl border p-8" onSubmit={submit}>
        <h1 className="text-xl font-semibold">Theatron Community</h1>
        <label className="block">{t("email")}<Input type="email" name="email" required autoComplete="username" /></label>
        <label className="block">{t("password")}<Input type="password" name="password" required autoComplete="current-password" /></label>
        {state === "failed" && <p role="alert">{errors("invalid_credentials")}</p>}
        <Button type="submit" disabled={state === "pending"}>{t("signIn")}</Button>
        <SourceLink />
      </form>
    </main>
  );
}
