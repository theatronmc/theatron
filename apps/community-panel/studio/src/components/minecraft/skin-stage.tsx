"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

export const SkinStage = dynamic(
  () => import("./skin-stage-renderer").then((module) => module.SkinStage),
  { ssr: false, loading: () => <Skeleton className="size-full" /> },
);
