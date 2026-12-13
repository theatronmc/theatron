import { type NpcPosition } from "@apeyron-engineering/shared-types";
import { readNpcPoint, liveNpcHeadSource, useResolvedNpcHead } from "@/features/authoring-kernel/public";
import { liveNpcKey } from "@/features/studio-world/components/world-map/map-legend/legend-model";
import { SelectionRing } from "@/features/studio-world/components/world-map/editor/markers/selection-ring";
import { HeadFace } from "@/features/studio-world/components/world-map/editor/markers/head-face";
import { Vitals } from "@/features/studio-world/components/world-map/editor/markers/vitals";

export function NpcLiveMarker({
  serverId,
  npc,
  authored,
  r,
  worldPerPx,
  onOpen,
  highlighted,
}: {
  serverId: string;
  npc: NpcPosition;
  authored?: ReturnType<typeof readNpcPoint>;
  r: number;
  worldPerPx: number;
  onOpen?: (key: string) => void;
  highlighted?: boolean;
}) {
  const head = useResolvedNpcHead(serverId, liveNpcHeadSource(npc, authored));

  const size = r * 2.2;
  const strokeW = worldPerPx * 1.5;
  const color = "var(--primary)";
  const interactive = !!onOpen;

  return (
    <g
      data-testid="npc-live-marker"
      style={{
        pointerEvents: interactive ? "auto" : "none",
        cursor: interactive ? "pointer" : undefined,
      }}
      onPointerDown={
        interactive
          ? (e) => {
              e.stopPropagation();
              onOpen!(liveNpcKey(npc));
            }
          : undefined
      }
    >
      {highlighted ? (
        <SelectionRing cx={npc.x} cz={npc.z} r={size * 0.85 + worldPerPx * 5} worldPerPx={worldPerPx} />
      ) : null}
      <circle
        cx={npc.x}
        cy={npc.z}
        r={size * 0.85}
        fill="none"
        stroke={color}
        strokeWidth={worldPerPx}
        strokeOpacity={0.5}
      />
      {head ? (
        <HeadFace
          image={head}
          cx={npc.x}
          cz={npc.z}
          size={size}
          strokeW={strokeW}
          color={color}
        />
      ) : (
        <circle
          cx={npc.x}
          cy={npc.z}
          r={r}
          fill={color}
          stroke="var(--surface)"
          strokeWidth={strokeW}
        />
      )}

      <Vitals
        cx={npc.x}
        headBottom={npc.z + size * 0.85}
        r={r}
        health={npc.health}
        maxHealth={npc.maxHealth}
        armor={npc.armor}
        chestplate={npc.chestplate}
      />

      <text
        x={npc.x}
        y={npc.z - size * 0.85 - r * 0.4}
        textAnchor="middle"
        fill={color}
        fontSize={14 * worldPerPx}
        style={{ userSelect: "none" }}
      >
        {npc.name}
      </text>
    </g>
  );
}
