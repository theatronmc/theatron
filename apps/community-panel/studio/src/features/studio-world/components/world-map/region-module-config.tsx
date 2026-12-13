"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

export const RegionModuleConfig = dynamic(
  () => import("./region-module-config-fields").then((module) => module.RegionModuleConfig),
  { loading: () => <Skeleton className="min-h-24 w-full" /> },
);
