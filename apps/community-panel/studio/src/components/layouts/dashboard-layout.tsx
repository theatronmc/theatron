"use client";

import { minecraftBackdrop as ambientImage } from "@/components/ui/assets";
import { DashboardFrame } from "@/components/ui/sidebar-rail";
import { Sidebar } from "./sidebar/sidebar";
import { BottomBar } from "./sidebar/bottom-bar";
import type { SidebarSlots } from "./sidebar/sidebar-slots";
import { useAuth } from "@/lib/auth";

export function DashboardLayout({
  menuKey,
  slots,
  children,
}: Readonly<{
  /** The EFFECTIVE role (`PLATFORM` / `TENANT_ADMIN`), resolved by the layout above. */
  menuKey?: string | null;
  /** App-specific content for the rail and bottom bar. */
  slots?: SidebarSlots;
  children: React.ReactNode;
}>) {
  const { user } = useAuth();

  return (
    <DashboardFrame
      ambientImageSrc={ambientImage.src}
      sidebar={<Sidebar user={user} menuKey={menuKey ?? null} slots={slots} />}
      bottomBar={<BottomBar menuKey={menuKey ?? null} slots={slots} />}
    >
      {children}
    </DashboardFrame>
  );
}
