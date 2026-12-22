import { StandardWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { ServersScreen } from "@/features/servers/public";

export default function Servers() {
  return (
    <StandardWorkspacePresentation>
      <ServersScreen />
    </StandardWorkspacePresentation>
  );
}
