"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

export const PublicationReviewScreen = dynamic(
  () => import("./publication-review-screen").then((module) => module.PublicationReviewScreen),
  { loading: () => <Skeleton className="min-h-[360px] w-full rounded-[28px]" /> },
);
