import type { ReactNode } from "react";
import { AuthoringServerProvider } from "@/features/authoring-kernel/public";
import { ItemThumbnailProvider } from "@/components/item-display/item-thumbnail";

/**
 * Shared server identity and providers; child route layouts own policy and presentation.
 * `ItemThumbnailProvider` lives here, not in the root layout: every custom item icon is a
 * server-workspace surface, and the root would put its queue on the landing page too.
 */
export default async function ServerWorkspaceLayout({
  children,
  params,
}: Readonly<{
  children: ReactNode;
  params: Promise<{ serverId: string }>;
}>) {
  const { serverId } = await params;
  return (
    <AuthoringServerProvider serverId={serverId}>
      <ItemThumbnailProvider>{children}</ItemThumbnailProvider>
    </AuthoringServerProvider>
  );
}
