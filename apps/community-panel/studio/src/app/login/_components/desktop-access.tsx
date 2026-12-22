"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-transport";
import type { AuthUser } from "@apeyron-engineering/shared-types";
import type { DesktopRequest } from "@/app/login/_lib/desktop-request";

export function DesktopAccess({ request, user }: Readonly<{ request: DesktopRequest; user: AuthUser }>) {
  const t = useTranslations("DesktopLogin");
  const [status, setStatus] = useState<"idle" | "pending" | "error">("idle");

  async function approve() {
    setStatus("pending");
    try {
      const result = await apiFetch<{ callbackUrl: string }>(
        "/auth/oauth/desktop/authorize",
        {
          method: "POST",
          body: JSON.stringify({ ...request, expectedUserId: user.id }),
        },
        { onUnauthorized: "throw" },
      );
      const url = new URL(result.callbackUrl);
      const code = url.searchParams.get("code") ?? "";
      if (
        url.origin + url.pathname !== request.redirectUri ||
        !/^[\w-]{43}$/.test(code) ||
        url.searchParams.get("state") !== request.state
      ) {
        throw new Error("Unexpected Launcher callback");
      }
      const callback = new URL(request.redirectUri);
      callback.searchParams.set("state", request.state);
      callback.searchParams.set("code", code);
      location.replace(callback.href);
    } catch {
      setStatus("error");
    }
  }

  function cancel() {
    const url = new URL(request.redirectUri);
    url.searchParams.set("error", "access_denied");
    url.searchParams.set("state", request.state);
    location.replace(url.href);
  }

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("account", { email: user.email })}</p>
      <p>{t("warning")}</p>
      {status === "error" && <p role="alert">{t("failed")}</p>}
      <div className="flex gap-3">
        <Button onClick={approve} disabled={status === "pending"}>
          {t("allow")}
        </Button>
        <Button onClick={cancel} disabled={status === "pending"} variant="outline">
          {t("cancel")}
        </Button>
      </div>
    </section>
  );
}
