import type { PublicationSection, ServerPublicationState } from "./server-publication-state";

/** What a rail or bottom-bar entry shows on top of its icon and name. */
export interface RailStatus {
  /** Replaces the entry's name: "Publishing", "Waiting for the server", "Restart needed", "Delivery failed". */
  label?: string;
  /** A count bubble; `label` is the link's accessible name, since the bubble is `aria-hidden`. */
  badge?: { count: number; label: string };
  /** A dot: saved work waiting (`primary`) or a problem (`warning`). */
  indicator?: { tone: "primary" | "warning"; label: string };
  /** Colours the entry; absent is the neutral, muted colour. */
  tone?: "warning" | "destructive";
  /** The server is applying a delivery: the icon becomes the spinner. A delivery merely waiting is not busy. */
  busy?: boolean;
}

export interface RailStatusCopy {
  savedChanges: string;
  publishBlocked: string;
  /** Resource pack changes with nothing else to count. */
  presentationChanges: string;
  publishing: string;
  waitingForServer: string;
  restartNeeded: string;
  deliveryFailed: string;
  changesToPublish: (count: number) => string;
}

/**
 * The Publish entry. A delivery's state names the entry (the spinner only while the server applies
 * it) and the count bubble stays beside it, so changes saved after a publish are still counted. With
 * no delivery, a blocked draft outranks resource pack changes that have nothing to count.
 */
export function publishRailStatus(state: ServerPublicationState, copy: RailStatusCopy): RailStatus {
  const delivery = deliveryRailStatus(state.delivery, copy);
  if (delivery) {
    if (state.count === 0) return delivery;
    // The label renames the link, so the count has to travel in the same name.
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

/**
 * The server rail's entries that hold saved work: a dot on Settings, Permissions and Studio while
 * their section has Unpublished Changes, and Publish's own status. `segment` is the entry's
 * address under the server.
 */
export function serverSectionRailStatus(
  segment: string,
  state: ServerPublicationState,
  copy: RailStatusCopy,
): RailStatus {
  if (segment === "publish") return publishRailStatus(state, copy);
  const section = SECTION_OF_SEGMENT[segment];
  return section && state.sections.has(section)
    ? { indicator: { tone: "primary", label: copy.savedChanges } }
    : {};
}
