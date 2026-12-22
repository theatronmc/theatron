import type { PublicationSection, ServerPublicationState } from "./server-publication-state";

export interface RailStatus {
  label?: string;
  badge?: { count: number; label: string };
  indicator?: { tone: "primary" | "warning"; label: string };
  tone?: "warning" | "destructive";
  busy?: boolean;
}

export interface RailStatusCopy {
  savedChanges: string;
  publishBlocked: string;
  presentationChanges: string;
  publishing: string;
  waitingForServer: string;
  restartNeeded: string;
  deliveryFailed: string;
  changesToPublish: (count: number) => string;
}

export function publishRailStatus(state: ServerPublicationState, copy: RailStatusCopy): RailStatus {
  const delivery = deliveryRailStatus(state.delivery, copy);
  if (delivery) {
    if (state.count === 0) return delivery;
    const countLabel = copy.changesToPublish(state.count);
    return {
      ...delivery,
      badge: { count: state.count, label: `${delivery.label}, ${countLabel}` },
    };
  }
  if (state.count > 0) return { badge: { count: state.count, label: copy.changesToPublish(state.count) } };
  if (state.blocked) return { indicator: { tone: "warning", label: copy.publishBlocked } };
  if (state.presentationChanged) return { indicator: { tone: "primary", label: copy.presentationChanges } };
  return {};
}

function deliveryRailStatus(
  delivery: ServerPublicationState["delivery"],
  copy: RailStatusCopy,
): (RailStatus & { label: string }) | null {
  switch (delivery) {
    case "pending":
      return { label: copy.waitingForServer };
    case "delivering":
      return { label: copy.publishing, busy: true };
    case "restart-required":
      return { label: copy.restartNeeded, tone: "warning" };
    case "failed":
      return { label: copy.deliveryFailed, tone: "destructive" };
    case "idle":
      return null;
  }
}

const SECTION_OF_SEGMENT: Record<string, PublicationSection> = {
  settings: "settings",
  permissions: "permissions",
  "studio/map": "studio",
};

export function serverSectionRailStatus(
  segment: string,
  state: ServerPublicationState,
  copy: RailStatusCopy,
): RailStatus {
  if (segment === "publish") return publishRailStatus(state, copy);
  const section = SECTION_OF_SEGMENT[segment];
  return section && state.sections.has(section) ? { indicator: { tone: "primary", label: copy.savedChanges } } : {};
}
