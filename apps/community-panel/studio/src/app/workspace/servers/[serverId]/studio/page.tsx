import { notFound, redirect } from "next/navigation";
import {
  canonicalStudioPath,
  parseStudioServerId,
  recognizedStudioSearchParams,
  studioPageSearchParams,
  type StudioPageSearchParams,
} from "@/lib/studio-route-contract";

/**
 * The bare Studio address is the entry point of the server dashboard's Studio
 * card. It lands on the Map.
 */
export default async function ServerStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ serverId: string }>;
  searchParams: Promise<StudioPageSearchParams>;
}) {
  const [{ serverId: rawServerId }, query] = await Promise.all([params, searchParams]);
  const serverId = parseStudioServerId(rawServerId);
  if (!serverId) notFound();
  const recognized = recognizedStudioSearchParams(studioPageSearchParams(query));
  // The Map reads its world from `world`; links built for flows carry `worldKey`.
  const world = recognized.get("world") ?? recognized.get("worldKey");
  recognized.delete("worldKey");
  if (world) recognized.set("world", world);
  const search = recognized.toString();
  const path = canonicalStudioPath(serverId, "map");
  redirect(search ? `${path}?${search}` : path);
}
