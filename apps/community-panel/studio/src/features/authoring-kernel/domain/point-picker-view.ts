export interface WorldBox {
  x: number;
  z: number;
  w: number;
  h: number;
}

/** Square view centered on (cx, cz), `span` blocks wide. */
export interface PointPickerView {
  cx: number;
  cz: number;
  span: number;
}

export const POINT_PICKER_SPAN = { min: 16, initial: 96, max: 2048 } as const;

export function pointPickerViewBox(view: PointPickerView): WorldBox {
  return { x: view.cx - view.span / 2, z: view.cz - view.span / 2, w: view.span, h: view.span };
}

/** Zooms about a world point, which stays under the cursor. A factor above 1 zooms out. */
export function zoomPointPickerView(
  view: PointPickerView,
  around: { x: number; z: number },
  factor: number,
): PointPickerView {
  const span = Math.min(POINT_PICKER_SPAN.max, Math.max(POINT_PICKER_SPAN.min, view.span * factor));
  const scale = span / view.span;
  return { cx: around.x - (around.x - view.cx) * scale, cz: around.z - (around.z - view.cz) * scale, span };
}

export function panPointPickerView(view: PointPickerView, dx: number, dz: number): PointPickerView {
  return { ...view, cx: view.cx - dx, cz: view.cz - dz };
}

export function pickedBlock(point: { x: number; z: number }): { x: number; z: number } {
  return { x: Math.round(point.x), z: Math.round(point.z) };
}

export function pointPickerGridStep(span: number): number {
  if (span <= 64) return 4;
  if (span <= 256) return 16;
  return span <= 1024 ? 64 : 256;
}

/** Returns the first usable center, falling back to the world origin. */
export function initialPickerCenter(candidates: ReadonlyArray<{ x?: unknown; z?: unknown } | null | undefined>): {
  x: number;
  z: number;
} {
  for (const candidate of candidates) {
    const x = Number(candidate?.x);
    const z = Number(candidate?.z);
    if (
      candidate &&
      candidate.x !== null &&
      candidate.x !== undefined &&
      candidate.z !== null &&
      candidate.z !== undefined &&
      Number.isFinite(x) &&
      Number.isFinite(z)
    )
      return { x, z };
  }
  return { x: 0, z: 0 };
}
