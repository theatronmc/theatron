import { notFound } from "next/navigation";
import { FlowVariablesScreen } from "@/features/studio-flow/public";
import { parseStudioServerId } from "@/lib/studio-route-contract";

export default async function StudioFlowVariablesPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId: rawServerId } = await params;
  const serverId = parseStudioServerId(rawServerId);
  if (!serverId) notFound();
  return <FlowVariablesScreen serverId={serverId} />;
}
