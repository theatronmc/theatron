import { PublicationReviewScreen } from "@/features/studio-publication/public";

export default async function ServerPublicationPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <PublicationReviewScreen serverId={serverId} />;
}
