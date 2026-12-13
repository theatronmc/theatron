"use client";

import Link from "next/link";
import { StatDashboard as SharedStatDashboard } from "@apeyron-engineering/shared-components/stat-card";

export {
  StatCard,
  type StatItem,
  type StatTone,
} from "@apeyron-engineering/shared-components/stat-card";

/** The shared dashboard with the router's `Link`, so a KPI tile with an `href` navigates client-side. */
export function StatDashboard(
  props: Omit<React.ComponentProps<typeof SharedStatDashboard>, "linkAs">,
) {
  return <SharedStatDashboard linkAs={Link} {...props} />;
}
