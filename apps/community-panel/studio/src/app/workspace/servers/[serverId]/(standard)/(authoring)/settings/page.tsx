import { GameRulesScreen } from "@/features/studio-rules/public";

export default async function ServerSettingsPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <GameRulesScreen serverId={serverId} />;
}
