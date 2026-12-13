import { notFound } from "next/navigation";
import { ItemDetailScreen } from "@/features/studio-items/public";
import { parseStudioServerId } from "@/lib/studio-route-contract";

export default async function ItemPage({
  params,
}: {
  params: Promise<{ serverId: string; itemId: string }>;
}) {
  const { serverId: rawServerId, itemId } = await params;
  const serverId = parseStudioServerId(rawServerId);
  if (
    !serverId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      itemId,
    )
  )
    notFound();
  return <ItemDetailScreen serverId={serverId} itemId={itemId} />;
}
