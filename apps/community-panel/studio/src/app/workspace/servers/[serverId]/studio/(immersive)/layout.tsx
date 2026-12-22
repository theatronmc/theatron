import type { ReactNode } from "react";
import { ImmersiveWorkspacePresentation } from "@/components/ui/workspace-presentation";

export default function ImmersiveStudioPresentationLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <ImmersiveWorkspacePresentation>{children}</ImmersiveWorkspacePresentation>;
}
