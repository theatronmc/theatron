import { useEffect, useRef } from "react";
import { type PlayerPosition } from "@apeyron-engineering/shared-types";
import { useServerPlayerHead } from "@/api/server-runtime";
import { playerKey } from "@/features/studio-world/components/world-map/map-legend/legend-model";
import { SelectionRing } from "@/features/studio-world/components/world-map/editor/markers/selection-ring";
import { HeadFace } from "@/features/studio-world/components/world-map/editor/markers/head-face";
import { Vitals } from "@/features/studio-world/components/world-map/editor/markers/vitals";

const LONG_PRESS_MS = 450;

const DRAG_SLOP_PX = 6;

function markerCursor(interactive: boolean, canDrag: boolean): "grab" | "pointer" | undefined {
  if (!interactive) return undefined;
  return canDrag ? "grab" : "pointer";
}

export function PlayerMarker({
  serverId,
  player,
  r,
  worldPerPx,
  onTap,
  draggable,
  toWorld,
  onDragStart,
  onDragMove,
  onDrop,
  onDragCancel,
  highlighted,
}: Readonly<{
  serverId: string;
  player: PlayerPosition;
  r: number;
  worldPerPx: number;
  onTap?: (key: string) => void;
  draggable?: boolean;
  toWorld?: (clientX: number, clientY: number) => { x: number; z: number };
  onDragStart?: (key: string, world: { x: number; z: number }) => void;
  onDragMove?: (world: { x: number; z: number }) => void;
  onDrop?: () => void;
  /** Abort a captured gesture without proposing a teleport. */
  onDragCancel?: () => void;
  highlighted?: boolean;
}>) {
  const head = useServerPlayerHead(serverId, player.uuid ?? player.name, player.name);
  const dataUrl = head.data ? `data:${head.data.contentType};base64,${head.data.bytes}` : null;

  const size = r * 2.4;
  const y0 = player.z - size / 2;
  const strokeW = worldPerPx * 1.5;

  const canDrag = !!(draggable && player.uuid && toWorld && onDragStart && onDragMove && onDrop);
  const interactive = !!onTap || canDrag;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  useEffect(() => clearTimer, []);

  function handleDown(e: React.PointerEvent<SVGGElement>) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    startRef.current = { x: e.clientX, y: e.clientY };
    draggingRef.current = false;
    movedRef.current = false;
    if (canDrag) {
      const px = e.clientX;
      const py = e.clientY;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        draggingRef.current = true;
        onDragStart(playerKey(player), toWorld(px, py));
      }, LONG_PRESS_MS);
    }
  }

  function handleMove(e: React.PointerEvent<SVGGElement>) {
    if (draggingRef.current) {
      if (canDrag) onDragMove(toWorld(e.clientX, e.clientY));
      return;
    }
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;
    if (dx * dx + dy * dy > DRAG_SLOP_PX * DRAG_SLOP_PX) {
      movedRef.current = true;
      clearTimer();
    }
  }

  function handleUp(e: React.PointerEvent<SVGGElement>) {
    clearTimer();
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (draggingRef.current) {
      draggingRef.current = false;
      if (canDrag) onDrop();
    } else if (!movedRef.current) {
      onTap?.(playerKey(player));
    }
  }

  function handleCancel(e: React.PointerEvent<SVGGElement>) {
    clearTimer();
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (draggingRef.current) {
      draggingRef.current = false;
      onDragCancel?.();
    }
  }

  return (
    <g
      style={{
        pointerEvents: interactive ? "auto" : "none",
        cursor: markerCursor(interactive, canDrag),
        touchAction: "none",
      }}
      onPointerDown={interactive ? handleDown : undefined}
      onPointerMove={interactive ? handleMove : undefined}
      onPointerUp={interactive ? handleUp : undefined}
      onPointerCancel={interactive ? handleCancel : undefined}
    >
      {highlighted ? <SelectionRing cx={player.x} cz={player.z} r={size * 0.85} worldPerPx={worldPerPx} /> : null}
      {dataUrl ? (
        <HeadFace
          image={{ url: dataUrl, skinAtlas: false }}
          cx={player.x}
          cz={player.z}
          size={size}
          strokeW={strokeW}
          color="var(--status-online)"
        />
      ) : (
        <>
          <circle cx={player.x} cy={player.z} r={r * 1.5} fill="var(--status-online)" fillOpacity={0.25} />
          <circle
            cx={player.x}
            cy={player.z}
            r={r}
            fill="var(--status-online)"
            stroke="var(--surface)"
            strokeWidth={strokeW}
          />
        </>
      )}

      <Vitals
        cx={player.x}
        headBottom={player.z + size / 2}
        r={r}
        health={player.health}
        maxHealth={player.maxHealth}
        armor={player.armor}
        chestplate={player.chestplate}
      />

      <text
        x={player.x}
        y={y0 - r * 0.8}
        textAnchor="middle"
        fill="var(--status-online)"
        fontSize={14 * worldPerPx}
        style={{ userSelect: "none" }}
      >
        {player.name}
      </text>
    </g>
  );
}
