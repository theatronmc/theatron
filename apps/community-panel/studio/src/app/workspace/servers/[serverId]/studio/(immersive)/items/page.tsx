import { notFound } from "next/navigation";
import { ItemsScreen } from "@/features/studio-items/public";
import {
  parseStudioServerId,
  recognizedStudioSearchParams,
  studioPageSearchParams,
  type StudioPageSearchParams,
} from "@/lib/studio-route-contract";

export default async function StudioItemsPage({
  params,
  searchParams,
}: {
  params: Promise<{ serverId: string }>;
  searchParams: Promise<StudioPageSearchParams>;
}) {
  const [{ serverId: rawServerId }, query] = await Promise.all([
    params,
    searchParams,
  ]);
  const serverId = parseStudioServerId(rawServerId);
  if (!serverId) notFound();
  recognizedStudioSearchParams(studioPageSearchParams(query));
  return <ItemsScreen serverId={serverId} />;
}
