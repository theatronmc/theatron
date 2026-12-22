"use client";

import { useTenantMembers } from "@/api/tenants";
import { useAuthorization } from "@/components/auth/authorization";

export default function Members() {
  const { isWorkspaceAdmin } = useAuthorization();
  const { data } = useTenantMembers({ limit: 100 }, { enabled: isWorkspaceAdmin });
  if (!isWorkspaceAdmin) return null;
  return (
    <main className="space-y-4 p-8">
      <h1>Members</h1>
      <ul>
        {data?.items.map((member) => (
          <li key={member.userId}>
            {member.email} · {member.role}
          </li>
        ))}
      </ul>
    </main>
  );
}
