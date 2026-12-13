import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { BackPill } from "@/components/ui/back-pill";
import { StandardWorkspacePresentation } from "@/components/ui/workspace-presentation";

export default async function StandardServerPresentationLayout({
  children,
}: {
  children: ReactNode;
}) {
  const t = await getTranslations("ServerRoutes");
  return (
    <StandardWorkspacePresentation>
      <BackPill href="/workspace" label={t("fleet")} />
      {children}
    </StandardWorkspacePresentation>
  );
}
