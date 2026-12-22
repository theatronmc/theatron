export function SelectionRing({
  cx,
  cz,
  r,
  worldPerPx,
}: Readonly<{ cx: number; cz: number; r: number; worldPerPx: number }>) {
  return (
    <circle
      data-testid="live-selection-ring"
      cx={cx}
      cy={cz}
      r={r}
      fill="var(--foreground)"
      fillOpacity={0.08}
      stroke="var(--foreground)"
      strokeWidth={worldPerPx * 2}
      style={{ pointerEvents: "none" }}
    />
  );
}
