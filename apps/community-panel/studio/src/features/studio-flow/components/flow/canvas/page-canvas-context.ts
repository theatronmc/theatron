import { createContext } from "react";
import type { ConnectionInProgress } from "@/features/studio-flow/components/flow/canvas/page-connection";

export const PageCanvasContext = createContext<{
  serverId?: string;
  standingNpcIds: ReadonlySet<string>;
  connectionInProgress?: ConnectionInProgress | null;
}>({
  standingNpcIds: new Set(),
});
