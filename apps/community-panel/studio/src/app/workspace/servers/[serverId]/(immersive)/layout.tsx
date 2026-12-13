import type { ReactNode } from "react";
import { ImmersiveWorkspacePresentation } from "@/components/ui/workspace-presentation";

export default function ImmersiveServerPresentationLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ImmersiveWorkspacePresentation>{children}</ImmersiveWorkspacePresentation>
  );
}
