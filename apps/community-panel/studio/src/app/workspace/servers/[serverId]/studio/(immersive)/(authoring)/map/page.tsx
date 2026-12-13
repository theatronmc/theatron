import { notFound } from "next/navigation";
import { StudioServerScreen } from "@/features/studio-world/public";
import { parseWorldMapUrlState } from "@/features/authoring-kernel/public";
import {
  studioPageSearchParams,
  parseStudioServerId,
  type StudioPageSearchParams,
} from "@/lib/studio-route-contract";

export default async function StudioMapPage({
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
  const initialUrlState = parseWorldMapUrlState(studioPageSearchParams(query));
  return (
    <StudioServerScreen
      serverId={serverId}
      initialUrlState={initialUrlState}
    />
  );
}
