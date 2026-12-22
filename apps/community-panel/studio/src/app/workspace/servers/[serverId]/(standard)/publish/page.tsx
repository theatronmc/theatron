import { PublicationReviewScreen } from "@/features/studio-publication/public";

// Publish can render its review placeholders while the runtime connection is still being resolved.
export default async function ServerPublicationPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = await params;
  return <PublicationReviewScreen serverId={serverId} />;
}
