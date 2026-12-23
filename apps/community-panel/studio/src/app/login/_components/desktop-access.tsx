"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AuthAlert, AuthNotice, AuthShell } from "@/components/layouts/auth-shell";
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
    <AuthShell title={t("title")} subtitle={t("account", { email: user.email })}>
      <div className="space-y-5">
        <AuthAlert show={status === "error"}>{t("failed")}</AuthAlert>
        <AuthNotice
          actions={
            <>
              <Button onClick={approve} disabled={status === "pending"} size="lg">
                {t("allow")}
              </Button>
              <Button onClick={cancel} disabled={status === "pending"} variant="outline" size="lg">
                {t("cancel")}
              </Button>
            </>
          }
        >
          <p>{t("warning")}</p>
        </AuthNotice>
      </div>
    </AuthShell>
  );
}
