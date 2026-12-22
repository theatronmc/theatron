import { NpcHeadImage, type NpcHeadImageValue } from "@/features/authoring-kernel/public";

export function HeadFace({
  image,
  cx,
  cz,
  size,
  strokeW,
  color,
}: Readonly<{
  image: NpcHeadImageValue;
  cx: number;
  cz: number;
  size: number;
  strokeW: number;
  color: string;
}>) {
  const x0 = cx - size / 2;
  const y0 = cz - size / 2;
  return (
    <>
      <rect
        x={x0 - strokeW}
        y={y0 - strokeW}
        width={size + strokeW * 2}
        height={size + strokeW * 2}
        rx={size * 0.12}
        fill="var(--surface)"
        opacity={0.65}
      />
      <NpcHeadImage image={image} x={x0} y={y0} size={size} />
      <rect
        x={x0}
        y={y0}
        width={size}
        height={size}
        rx={size * 0.08}
        fill="none"
        stroke={color}
        strokeWidth={strokeW}
      />
    </>
  );
}
