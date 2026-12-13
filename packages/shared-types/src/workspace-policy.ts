/** A null count means unlimited. Zero permits no additional active resources. */
export interface WorkspaceValues {
  "servers.max": number | null;
  "collaborators.max": number | null;
  "resource-pack.max-bytes": number;
  "flow.node-tier": "core" | "advanced";
  "gesture.npc": boolean;
  "npc.advanced-triggers": boolean;
  "gesture.player-emotes": boolean;
}

export interface WorkspacePolicy {
  workspaceId: string;
  source: "local" | "hosted";
  revision: string;
  values: WorkspaceValues;
}
