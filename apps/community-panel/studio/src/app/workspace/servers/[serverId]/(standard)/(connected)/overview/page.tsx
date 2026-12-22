import { ServerDashboard } from "@/features/servers/public";

export default async function ServerOverviewPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <ServerDashboard serverId={serverId} />;
}
