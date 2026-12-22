import { ServerPlayersContent } from "./_components/server-players-content";

export default async function ServerPlayersPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <ServerPlayersContent serverId={serverId} />;
}
