import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import { useDispatchIntent } from "@/api/control-intents";
import { playerKey } from "@/features/studio-world/components/world-map/map-legend/legend-model";
import { teleportFailureMessage } from "@/features/studio-world/components/world-map/teleport-drag";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useMapKeyboard } from "@/features/studio-world/components/world-map/editor/use-map-keyboard";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";

export function usePlayerTeleportDrag({
  viewport, cancelAnim, setModerateKey, setPlayerDrag, playerDrag, livePresenceStore, selectedWorldKey,
  setPendingTeleport, pendingTeleport, tTeleport, serverId,
}: Pick<ReturnType<typeof useMapToolState>,
    | "viewport"
    | "setModerateKey"
    | "setPlayerDrag"
    | "playerDrag"
    | "livePresenceStore"
    | "setPendingTeleport"
    | "pendingTeleport"
    | "tTeleport"
  > & Pick<ReturnType<typeof useMapKeyboard>,
    | "cancelAnim"
  > & Pick<WorldMapWorkspaceProps,
    | "selectedWorldKey"
    | "serverId"
  >) {

  const teleport = useDispatchIntent();

  const startPlayerDrag = useCallback(
    (key: string, world: { x: number; z: number }) => {
      viewport.setFollowing(false);
      cancelAnim();
      setModerateKey(null);
      setPlayerDrag({ key, x: world.x, z: world.z });
    },
    [cancelAnim, viewport, setModerateKey, setPlayerDrag],
  );

  const movePlayerDrag = useCallback((world: { x: number; z: number }) => {
    setPlayerDrag((d) => (d ? { ...d, x: world.x, z: world.z } : d));
  }, [setPlayerDrag]);

  const cancelPlayerDrag = useCallback(() => setPlayerDrag(null), [setPlayerDrag]);

  const dropPlayerDrag = useCallback(() => {
    const d = playerDrag;
    setPlayerDrag(null);
    if (!d) return;
    const player = livePresenceStore
      .getState()
      .players.find(
        (candidate) =>
          (!selectedWorldKey || candidate.world === selectedWorldKey) &&
          playerKey(candidate) === d.key,
      ) ?? null;
    if (player)
      setPendingTeleport({ key: d.key, player, x: d.x, z: d.z, sent: false });
  }, [livePresenceStore, playerDrag, selectedWorldKey, setPendingTeleport, setPlayerDrag]);

  const cancelTeleport = useCallback(() => setPendingTeleport(null), [setPendingTeleport]);

  const confirmTeleport = useCallback(() => {
    if (!pendingTeleport || pendingTeleport.sent) return;
    const { player, x, z } = pendingTeleport;
    const uuid = player.uuid;
    if (!uuid) {
      toast.error(tTeleport("toast.missingIdentifier"));
      setPendingTeleport(null);
      return;
    }
    setPendingTeleport((p) => (p ? { ...p, sent: true } : p));
    teleport.mutate(
      {
        serverId,
        type: "player.teleport",
        targetUuid: uuid,
        params: { world: player.world, x: Math.round(x), z: Math.round(z) },
        awaitSettlement: true,
      },
      {
        onSuccess: (res) => {
          if (res.status === "rejected") {
            toast.error(tTeleport("toast.offline"));
            setPendingTeleport(null);
          } else if (res.status === "failed") {
            toast.error(teleportFailureMessage(res.result?.error, tTeleport));
            setPendingTeleport(null);
          } else if (res.status === "dispatched") {
            toast.info(tTeleport("toast.inProgress"));
          } else {
            toast.success(tTeleport("toast.done", { name: player.name }));
          }
        },
        onError: () => {
          toast.error(tTeleport("toast.sendFailed"));
          setPendingTeleport(null);
        },
      },
    );
  }, [pendingTeleport, serverId, teleport, tTeleport, setPendingTeleport]);

  const pendingSentKey = pendingTeleport?.sent ? pendingTeleport.key : null;
  useEffect(() => {
    if (!pendingSentKey) return;
    const timer = setTimeout(
      () => setPendingTeleport((p) => (p?.key === pendingSentKey ? null : p)),
      8000,
    );
    return () => clearTimeout(timer);
  }, [pendingSentKey, setPendingTeleport]);

  return {
    teleport, startPlayerDrag, movePlayerDrag, cancelPlayerDrag, dropPlayerDrag, cancelTeleport,
    confirmTeleport,
  };
}
