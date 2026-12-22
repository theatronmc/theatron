"use client";

import { SourceLink } from "@/components/brand/source-link";
import { ReportingSettings } from "./_components/reporting-settings";
import { useAuth } from "@/lib/auth";

export default function Account() {
  const { user, tenants } = useAuth();
  return (
    <main className="space-y-4 p-8">
      <h1>{tenants[0]?.name}</h1>
      <p>{user?.email}</p>
      <ReportingSettings />
      <SourceLink />
    </main>
  );
}
