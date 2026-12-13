"use client";

import { useMutation } from "@tanstack/react-query";
import { useApi, type Api } from "@/lib/api-client";
import type { MutationConfig } from "@/lib/react-query";

export type ControlIntentType =
  | "player.kick"
  | "player.ban"
  | "player.mute"
  | "player.gamemode"
  | "player.teleport"
  | "player.permission.assign"
  | "player.permission.remove"
  | "player.permission.promote"
  | "player.permission.demote"
  | "map.render.full.start"
  | "map.render.full.resume"
  | "map.render.cancel"
  | "map.rendering.pause"
  | "map.rendering.resume"
  | "story.variables.reset";

export interface DispatchIntentInput {
  serverId: string;
  type: ControlIntentType;
  /** The live player's stable uuid — the intent's target. */
  targetUuid?: string;
  params: Record<string, unknown>;
  /** Wait for the plugin acknowledgement when runtime failure must be shown to the operator. */
  awaitSettlement?: boolean;
}

/** A rejected intent is a successful HTTP response when the server is offline. */
export interface ModerateIntentResult {
  id: string;
  status: "dispatched" | "rejected" | "acked" | "failed";
  result?: {
    ok: boolean;
    error?: string | null;
    outcome?: string | null;
    from?: string | null;
    to?: string | null;
  } | null;
}

export const dispatchIntent = async (api: Api, input: DispatchIntentInput) => {
  const { awaitSettlement, ...request } = input;
  const dispatched = await api.post<ModerateIntentResult>("/api/tenants/intents", request);
  if (!awaitSettlement || dispatched.status !== "dispatched") return dispatched;
  for (let attempt = 0; attempt < 80; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const current = await api.get<ModerateIntentResult>(`/api/tenants/intents/${dispatched.id}`);
    if (current.status !== "dispatched") return current;
  }
  return dispatched;
};

export function useDispatchIntent(config?: MutationConfig<typeof dispatchIntent>) {
  const api = useApi();
  return useMutation({
    meta: { silentError: true },
    ...config,
    mutationFn: (input: DispatchIntentInput) => dispatchIntent(api, input),
  });
}
