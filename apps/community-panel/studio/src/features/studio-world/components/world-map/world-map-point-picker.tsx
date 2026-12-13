"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

export const WorldMapPointPicker = dynamic(
  () => import("./world-map-point-picker-canvas").then((module) => module.WorldMapPointPicker),
  { loading: () => <Skeleton className="aspect-square max-h-[42vh] w-full" /> },
);
