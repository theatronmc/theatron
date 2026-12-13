import { type MapMarker, mapYawToSvgRotation, readNpcPoint, useNpcHead } from "@/features/authoring-kernel/public";
import { MARKER_COLOR } from "@/features/studio-world/components/world-map/world-map-layers";
import { HeadFace } from "@/features/studio-world/components/world-map/editor/markers/head-face";

export function AuthoredNpcHead({
  serverId,
  marker,
  r,
  strokeW,
  sel,
}: {
  serverId: string;
  marker: MapMarker;
  r: number;
  strokeW: number;
  sel: boolean;
}) {
  const image = useNpcHead(serverId, readNpcPoint(marker.npc));
  const size = r * 2.4;
  const yaw = marker.orientation?.yaw ?? 0;

  if (!image) {
    return (
      <>
        <circle
          cx={marker.x}
          cy={marker.z}
          r={r}
          fill={MARKER_COLOR.npc}
          stroke="var(--surface)"
          strokeWidth={strokeW}
        />
        {sel && (
          <circle
            cx={marker.x}
            cy={marker.z}
            r={r * 1.8}
            fill="none"
            stroke={MARKER_COLOR.npc}
            strokeWidth={strokeW / 1.5}
            strokeOpacity={0.6}
          />
        )}
      </>
    );
  }

  return (
    <>
      <g transform={`rotate(${mapYawToSvgRotation(yaw)} ${marker.x} ${marker.z})`}>
        <HeadFace
          image={image}
          cx={marker.x}
          cz={marker.z}
          size={size}
          strokeW={strokeW}
          color={MARKER_COLOR.npc}
        />
      </g>
      {sel && (
        <rect
          x={marker.x - size / 2 - strokeW * 2}
          y={marker.z - size / 2 - strokeW * 2}
          width={size + strokeW * 4}
          height={size + strokeW * 4}
          rx={size * 0.16}
          fill="none"
          stroke={MARKER_COLOR.npc}
          strokeWidth={strokeW}
          strokeOpacity={0.6}
        />
      )}
    </>
  );
}
