import type { ReactNode } from "react";
import { StudioWorldPortsProvider } from "@/features/studio-world/public";

/** Every Studio route: the map-side components the Flow editors render come from here (authoring-kernel ports). */
export default function StudioLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <StudioWorldPortsProvider>{children}</StudioWorldPortsProvider>;
}
