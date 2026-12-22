import type { ReactNode } from "react";
import { AuthoringServerProvider } from "@/features/authoring-kernel/public";
import { ItemThumbnailProvider } from "@/components/item-display/item-thumbnail";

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
