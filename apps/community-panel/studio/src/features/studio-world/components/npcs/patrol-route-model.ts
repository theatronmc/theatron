import {
  DEFAULT_PATROL_ROUTE,
  type MapMarker,
  type PatrolPoint,
  type PatrolRoute,
} from "@/features/authoring-kernel/public";

export function patrolRouteWithDefaults(route: PatrolRoute | null): PatrolRoute {
  return route ?? DEFAULT_PATROL_ROUTE;
}

export function withPatrolPoint(route: PatrolRoute | null, point: PatrolPoint): PatrolRoute {
  const current = patrolRouteWithDefaults(route);
  return { ...current, enabled: true, points: [...current.points, point] };
}

export function movePatrolPoint(route: PatrolRoute, index: number, point: PatrolPoint): PatrolRoute {
  return {
    ...route,
    points: route.points.map((candidate, candidateIndex) => (candidateIndex === index ? point : candidate)),
  };
}

export function removePatrolPoint(route: PatrolRoute, index: number): PatrolRoute {
  const points = route.points.filter((_, candidateIndex) => candidateIndex !== index);
  return { ...route, points, enabled: route.enabled && points.length >= 2 };
}

export function reorderPatrolPoint(route: PatrolRoute, from: number, to: number): PatrolRoute {
  if (from === to || from < 0 || to < 0 || from >= route.points.length || to >= route.points.length) return route;
  const points = [...route.points];
  const [item] = points.splice(from, 1);
  if (!item) return route;
  points.splice(to, 0, item);
  return { ...route, points };
}

export function isAnchorMarker(marker: MapMarker, anchor: { x: number; z: number; label: string }) {
  return (
    marker.kind === "npc" &&
    Math.round(marker.x) === Math.round(anchor.x) &&
    Math.round(marker.z) === Math.round(anchor.z) &&
    marker.label === anchor.label
  );
}
