import { ItemTextureImage } from "@/features/studio-world/components/world-map/editor/markers/item-texture-image";

export function Vitals({
  cx,
  headBottom,
  r,
  health,
  maxHealth,
  armor,
  chestplate,
}: {
  cx: number;
  headBottom: number;
  r: number;
  health?: number;
  maxHealth?: number;
  armor?: number;
  chestplate?: string;
}) {
  const barH = r * 0.55;
  const iconS = r * 1.3;
  const gap = r * 0.22;
  const barW = r * 2.6;
  const rowH = Math.max(barH, iconS);
  const rowStep = rowH + gap * 0.6;
  const totalW = iconS + gap + barW;
  const x0 = cx - totalW / 2;
  const barX = x0 + iconS + gap;

  const hasHealth =
    typeof health === "number" &&
    typeof maxHealth === "number" &&
    maxHealth > 0;
  const hRatio = hasHealth ? Math.max(0, Math.min(1, health! / maxHealth!)) : 0;
  const hColor =
    hRatio > 0.6
      ? "var(--primary)"
      : hRatio > 0.3
        ? "var(--status-warning)"
        : "var(--destructive)";

  const hasArmor = (typeof armor === "number" && armor > 0) || !!chestplate;
  const aRatio =
    typeof armor === "number" ? Math.max(0, Math.min(1, armor / 20)) : 0;

  const healthRowY = headBottom + gap;
  const armorRowY = hasHealth ? healthRowY + rowStep : healthRowY;
  const iconY = (rowY: number) => rowY + rowH / 2 - iconS / 2;
  const barTop = (rowY: number) => rowY + rowH / 2 - barH / 2;

  return (
    <g style={{ pointerEvents: "none" }}>
      {hasHealth && (
        <>
          <image
            href="/minecraft/heart.png"
            x={x0}
            y={iconY(healthRowY)}
            width={iconS}
            height={iconS}
            style={{ imageRendering: "pixelated" }}
          />
          <rect
            x={barX}
            y={barTop(healthRowY)}
            width={barW}
            height={barH}
            rx={barH / 2}
            fill="var(--surface)"
            opacity={0.85}
          />
          <rect
            x={barX}
            y={barTop(healthRowY)}
            width={Math.max(0, barW * hRatio)}
            height={barH}
            rx={barH / 2}
            fill={hColor}
          />
        </>
      )}
      {hasArmor && (
        <>
          {chestplate && (
            <ItemTextureImage
              itemKey={chestplate}
              x={x0}
              y={iconY(armorRowY)}
              size={iconS}
            />
          )}
          <rect
            x={barX}
            y={barTop(armorRowY)}
            width={barW}
            height={barH}
            rx={barH / 2}
            fill="var(--surface)"
            opacity={0.85}
          />
          <rect
            x={barX}
            y={barTop(armorRowY)}
            width={Math.max(0, barW * aRatio)}
            height={barH}
            rx={barH / 2}
            fill="var(--muted-foreground)"
          />
        </>
      )}
    </g>
  );
}
