"use client";

import { createContext } from "react";

export type TourName = "studio_tour" | "flow_tour";
export type TourSource = "offer" | "button";
export type TourDismissal = "skip" | "esc" | "dialog";

type TourEvent = `${TourName}.${"offered" | "started" | "step_viewed" | "completed" | "dismissed"}`;
type TourObserver = (name: TourEvent, detail?: { step?: number; source?: TourSource; via?: TourDismissal }) => void;

export const TourEvents = createContext<TourObserver>(() => {});
