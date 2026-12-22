"use client";

import Link from "next/link";
import { StatDashboard as SharedStatDashboard } from "@apeyron-engineering/shared-components/stat-card";

export { StatCard, type StatItem, type StatTone } from "@apeyron-engineering/shared-components/stat-card";

export function StatDashboard(props: Readonly<Omit<React.ComponentProps<typeof SharedStatDashboard>, "linkAs">>) {
  return <SharedStatDashboard linkAs={Link} {...props} />;
}
