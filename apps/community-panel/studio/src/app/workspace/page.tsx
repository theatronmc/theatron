import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { WorkspaceHomeScreen } from "@/features/servers/public";

export default function Workspace() {
  return (
    <WideWorkspacePresentation>
      <WorkspaceHomeScreen extras={null} />
    </WideWorkspacePresentation>
  );
}
