import type { ReactNode } from "react";

export function gridLines(vb: { x: number; z: number; w: number; h: number }, step: number): ReactNode[] {
  const lines: ReactNode[] = [];
  const startX = Math.floor(vb.x / step) * step;
  const startZ = Math.floor(vb.z / step) * step;
  const strokeWidth = vb.w / 800;
  for (let x = startX; x <= vb.x + vb.w; x += step) {
    const axis = x === 0;
    lines.push(
      <line
        key={`x${x}`}
        x1={x}
        y1={vb.z}
        x2={x}
        y2={vb.z + vb.h}
        stroke={axis ? "var(--border-strong)" : "var(--border)"}
        strokeWidth={axis ? strokeWidth * 2 : strokeWidth}
        strokeOpacity={axis ? 0.9 : 0.5}
      />,
    );
  }
  for (let z = startZ; z <= vb.z + vb.h; z += step) {
    const axis = z === 0;
    lines.push(
      <line
        key={`z${z}`}
        x1={vb.x}
        y1={z}
        x2={vb.x + vb.w}
        y2={z}
        stroke={axis ? "var(--border-strong)" : "var(--border)"}
        strokeWidth={axis ? strokeWidth * 2 : strokeWidth}
        strokeOpacity={axis ? 0.9 : 0.5}
      />,
    );
  }
  return lines;
}
