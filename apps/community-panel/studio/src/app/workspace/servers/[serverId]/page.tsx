import { redirect } from "next/navigation";

/**
 * `/workspace/servers/<id>` has no screen of its own — it lands on the overview.
 *
 * It used to redirect to `scenarios`, on the argument that authoring is where the work is and
 * a landing page would be one click in the way. That argument was right about the DASHBOARD's
 * primary action, which still jumps straight to `scenarios` and skips this route entirely.
 * It was wrong about the table: clicking a server in an administration list means "show me
 * this server", and answering with a content editor was a non-sequitur — as well as the
 * reason the operational screen went unbuilt for so long.
 */
export default async function ServerAuthoringIndex({
  params,
}: {
  params: Promise<{ serverId: string }>;
}) {
  const { serverId } = await params;
  redirect(`/workspace/servers/${serverId}/overview`);
}
