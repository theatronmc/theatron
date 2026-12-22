import { ServerDashboard } from "@/features/servers/public";

/**
 * `/workspace/servers/:id/overview` — the server's operational screen.
 *
 * A thin route, like every other tab under this layout: the screen itself is a component so
 * nothing about it depends on being mounted at this particular URL.
 */
export default async function ServerOverviewPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <ServerDashboard serverId={serverId} />;
}
