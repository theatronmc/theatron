import { NpcRosterScreen } from "@/features/studio-world/public";

/**
 * `/workspace/servers/<id>/studio/npcs` — the current server's NPCs, a Studio sub-section.
 *
 * A thin route file, like its siblings: the server layout supplies `AuthoringServerProvider`,
 * so the screen inherits its current server identity while the data hook owns tenant API access.
 *
 * The screen lists every region's inhabitants (the `population` crowds authored on the map) and
 * opens each as a character-profile sheet.
 */
export default function AdminServerNpcsPage() {
  return <NpcRosterScreen />;
}
