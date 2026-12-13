export interface MapViewport {
  cx: number;
  cz: number;
  span: number;
}

export const MIN_MAP_VIEWPORT_SPAN = 20;
export const MAX_MAP_VIEWPORT_SPAN = 4_096;
/** How close the camera frames one point or entity it is taken to (world blocks across width). */
export const FOCUS_MAP_VIEWPORT_SPAN = 120;

export function clampMapViewportSpan(span: number): number {
  return Math.min(MAX_MAP_VIEWPORT_SPAN, Math.max(MIN_MAP_VIEWPORT_SPAN, span));
}

export function zoomMapViewportAtPoint(
  view: MapViewport,
  point: { x: number; z: number },
  factor: number,
): MapViewport {
  const span = clampMapViewportSpan(view.span * factor);
  const ratio = span / view.span;
  return {
    span,
    cx: point.x - (point.x - view.cx) * ratio,
    cz: point.z - (point.z - view.cz) * ratio,
  };
}

/** Preserve the touched world point while a two-finger gesture zooms and pans. */
export function pinchViewport({
  startView,
  viewport,
  startMidpoint,
  currentMidpoint,
  startDistance,
  currentDistance,
}: {
  startView: MapViewport;
  viewport: { width: number; height: number };
  startMidpoint: { x: number; y: number };
  currentMidpoint: { x: number; y: number };
  startDistance: number;
  currentDistance: number;
}): MapViewport {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const aspect = height / width;
  const startHeight = startView.span * aspect;
  const anchorX =
    startView.cx -
    startView.span / 2 +
    (startMidpoint.x / width) * startView.span;
  const anchorZ =
    startView.cz - startHeight / 2 + (startMidpoint.y / height) * startHeight;
  const span = clampMapViewportSpan(
    startView.span * (startDistance / Math.max(1, currentDistance)),
  );
  const nextHeight = span * aspect;

  return {
    cx: anchorX - (currentMidpoint.x / width) * span + span / 2,
    cz: anchorZ - (currentMidpoint.y / height) * nextHeight + nextHeight / 2,
    span,
  };
}
