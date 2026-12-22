import type { ReactNode } from "react";
import { StudioWorldPortsProvider } from "@/features/studio-world/public";

export default function StudioLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <StudioWorldPortsProvider>{children}</StudioWorldPortsProvider>;
}
