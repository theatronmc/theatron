"use client";

import { useEffect, type ReactNode } from "react";
import { Server } from "lucide-react";
import { useTranslations } from "next-intl";
import { BrandLoader } from "@/components/brand/brand-loader";
import { workspaceItems, type Navigation } from "@/components/layouts/sidebar/rail-items";
import { WorkspaceChrome } from "@/components/layouts/workspace-chrome";
import { useStoreNavItem } from "@/features/store/public";
import { useAuth } from "@/lib/auth";

export default function Workspace({ children }: Readonly<{ children: ReactNode }>) {
  const { status } = useAuth();
  useEffect(() => {
    if (status === "anonymous")
      location.replace("/login?from=" + encodeURIComponent(location.pathname + location.search));
  }, [status]);
  if (status !== "authenticated") return <BrandLoader />;
  return <SignedInWorkspace>{children}</SignedInWorkspace>;
}

function SignedInWorkspace({ children }: Readonly<{ children: ReactNode }>) {
  const t = useTranslations("ServersTable");
  const store = useStoreNavItem();
  const navigation: Navigation = (role) => [
    ...workspaceItems(role),
    { href: "/workspace/servers", label: t("title"), icon: Server, exact: true },
    ...(store ? [store] : []),
  ];
  const badge = { label: "Community", color: "var(--primary)" };
  return (
    <WorkspaceChrome slots={{ rail: { navigation, badge, badgeTitle: "Theatron Community" } }}>
      {children}
    </WorkspaceChrome>
  );
}
