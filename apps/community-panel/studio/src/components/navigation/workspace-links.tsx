"use client";

import { createContext, useContext } from "react";

interface WorkspaceLinks {
  invite: string;
  catalog: string;
  launcher: string;
  plugin: string;
}

export const WorkspaceLinksContext = createContext<WorkspaceLinks | null>(null);
export const useWorkspaceLinks = () => useContext(WorkspaceLinksContext);
