import type { ReactNode } from "react";
import { ServerRouteGate } from "@/features/servers/public";
import { ImmersiveWorkspacePresentation } from "@/components/ui/workspace-presentation";

export default async function StudioFlowRouteLayout({
  children,
  params,
}: Readonly<{
  children: ReactNode;
  params: Promise<{ serverId: string }>;
}>) {
  const { serverId } = await params;
  return (
    <ImmersiveWorkspacePresentation>
      <ServerRouteGate policy="authoring" serverId={serverId} showActionBar>
        {children}
      </ServerRouteGate>
    </ImmersiveWorkspacePresentation>
  );
}
