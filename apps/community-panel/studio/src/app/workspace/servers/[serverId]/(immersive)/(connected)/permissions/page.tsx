"use client";

import { use } from "react";
import { PermissionsScreen } from "@/features/permissions/public";

export default function PermissionsPage({ params }: Readonly<{ params: Promise<{ serverId: string }> }>) {
  const { serverId } = use(params);
  return <PermissionsScreen serverId={serverId} />;
}
