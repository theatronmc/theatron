import { notFound, redirect } from "next/navigation";
import {
  canonicalStudioPath,
  parseStudioServerId,
  recognizedStudioSearchParams,
  studioPageSearchParams,
  type StudioPageSearchParams,
} from "@/lib/studio-route-contract";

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
  const world = recognized.get("world") ?? recognized.get("worldKey");
  recognized.delete("worldKey");
  if (world) recognized.set("world", world);
  const search = recognized.toString();
  const path = canonicalStudioPath(serverId, "map");
  redirect(search ? `${path}?${search}` : path);
}
