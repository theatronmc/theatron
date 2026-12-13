"use client";

import dynamic from "next/dynamic";
import { FleetSkeleton } from "./fleet-skeleton";

export const WorkspaceHomeScreen = dynamic(
  () => import("./fleet-home-screen").then((module) => module.WorkspaceHomeScreen),
  { loading: FleetSkeleton },
);
