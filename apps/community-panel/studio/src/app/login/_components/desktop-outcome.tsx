"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { AuthNotice, AuthShell } from "@/components/layouts/auth-shell";

export function DesktopOutcome({ sent }: Readonly<{ sent: boolean }>) {
  const t = useTranslations("DesktopLogin");
  return (
    <AuthShell
      title="Theatron Launcher"
      status={sent ? { icon: "check", tone: "success" } : { icon: XIcon, tone: "error" }}
    >
      <AuthNotice>
        <p role="status">{t(sent ? "sent" : "failed")}</p>
      </AuthNotice>
    </AuthShell>
  );
}
