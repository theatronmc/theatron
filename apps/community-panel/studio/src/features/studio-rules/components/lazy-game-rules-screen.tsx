"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

export const GameRulesScreen = dynamic(
  () => import("./game-rules-screen").then((module) => module.GameRulesScreen),
  { loading: () => <Skeleton className="min-h-[360px] w-full rounded-[28px]" /> },
);
