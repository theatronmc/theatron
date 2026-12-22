import { createContext } from "react";

export const PageCanvasContext = createContext<{ serverId?: string; standingNpcIds: ReadonlySet<string> }>({
  standingNpcIds: new Set(),
});
