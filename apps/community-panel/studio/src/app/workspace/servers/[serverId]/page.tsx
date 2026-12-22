import { redirect } from "next/navigation";

export default async function ServerAuthoringIndex({ params }: { params: Promise<{ serverId: string }> }) {
  const { serverId } = await params;
  redirect(`/workspace/servers/${serverId}/overview`);
}
