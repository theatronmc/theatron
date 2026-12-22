import type { ReactNode } from "react";
import { ServerRouteGate } from "@/features/servers/public";

export default async function AuthoringImmersiveServerRoutesLayout({
  children,
  params,
}: Readonly<{
  children: ReactNode;
  params: Promise<{ serverId: string }>;
}>) {
  const { serverId } = await params;
  return (
    <ServerRouteGate policy="authoring" serverId={serverId} showActionBar>
      {children}
    </ServerRouteGate>
  );
}
