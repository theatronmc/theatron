"use client";

import { useCallback, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { useServerLink } from "@/api/server-runtime";
import { TourEvents, type TourSource, type TourDismissal, type TourName } from "./tour-events";
import { readTourState, shouldOfferTour, writeTourState, type TourState } from "./tour-state";

export interface TourStepDef<Id extends string = string> {
  id: Id;
  target: string;
  placement: "top" | "bottom" | "left" | "right" | "bottom-end";
}

export interface TourCopy<Id extends string = string> {
  inviteTitle: string;
  inviteBody: string;
  step: (id: Id) => { title: string; body: string };
}

export interface TourDefinition<Id extends string = string> {
  tour: TourName;
  storageKey: string;
  steps: readonly TourStepDef<Id>[];
  minWidth: number;
}

export type RunningTourStep = TourStepDef & { title: string; body: string; position: number };

export type TourEnd = { finished: true } | { finished: false; via: TourDismissal };

export function presentTourSteps<Id extends string>(
  steps: readonly TourStepDef<Id>[],
  copy: TourCopy<Id>,
  isOnScreen: (target: string) => boolean,
): RunningTourStep[] {
  return steps.flatMap((step, index) =>
    isOnScreen(step.target) ? [{ ...step, ...copy.step(step.id), position: index + 1 }] : [],
  );
}

export interface GuidedTour<Id extends string = string> {
  launcherRef: RefObject<HTMLButtonElement | null>;
  visible: boolean;
  start: () => void;
  invite: { title: string; body: string } | null;
  acceptInvite: () => void;
  dismissInvite: () => void;
  steps: RunningTourStep[] | null;
  activeStep: Id | null;
  onStepViewed: (index: number) => void;
  onEnd: (end: TourEnd) => void;
}

function useViewportWidth() {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const sync = () => setWidth(window.innerWidth);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  return width;
}

export function useGuidedTour<Id extends string>({
  definition: { tour, storageKey, steps, minWidth },
  copy,
  serverId,
  canEdit,
}: {
  definition: TourDefinition<Id>;
  copy: TourCopy<Id>;
  serverId: string | undefined;
  canEdit: boolean;
}): GuidedTour<Id> {
  const track = useContext(TourEvents);
  const width = useViewportWidth();
  const [stored, setStored] = useState<TourState | null | undefined>(undefined);
  const [inviting, setInviting] = useState(false);
  const [running, setRunning] = useState<RunningTourStep[] | null>(null);
  const [activeStep, setActiveStep] = useState<Id | null>(null);
  const reached = useRef(0);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const link = useServerLink(serverId, { enabled: !!serverId && stored === null });

  useEffect(() => setStored(readTourState(storageKey)), [storageKey]);

  const save = useCallback(
    (status: TourState["status"], step = 0) => setStored(writeTourState(storageKey, { status, step })),
    [storageKey],
  );

  const offer = shouldOfferTour({ width, minWidth, canEdit, linkStatus: link.data?.status, state: stored });
  useEffect(() => {
    if (!offer) return;
    save("offered");
    track(`${tour}.offered`);
    setInviting(true);
  }, [offer, save, track, tour]);

  const begin = (source: TourSource) => {
    if (running) return;
    const present = presentTourSteps(steps, copy, (target) => !!document.querySelector(`[data-tour="${target}"]`));
    const first = present[0];
    if (!first || present.length < 2) return;
    reached.current = first.position;
    setInviting(false);
    save("started", reached.current);
    track(`${tour}.started`, { source });
    setRunning(present);
  };

  return {
    launcherRef,
    visible: width >= minWidth,
    start: () => begin("button"),
    invite: inviting && !running ? { title: copy.inviteTitle, body: copy.inviteBody } : null,
    acceptInvite: () => begin("offer"),
    dismissInvite: () => {
      save("dismissed");
      track(`${tour}.dismissed`, { via: "skip" });
      setInviting(false);
    },
    steps: running,
    activeStep,
    onStepViewed: (index) => {
      const step = running?.[index];
      if (!step) return;
      reached.current = step.position;
      save("started", step.position);
      track(`${tour}.step_viewed`, { step: step.position });
      setActiveStep(step.id as Id);
    },
    onEnd: (end) => {
      if (end.finished) {
        save("completed", reached.current);
        track(`${tour}.completed`);
      } else {
        save("dismissed", reached.current);
        track(`${tour}.dismissed`, { step: reached.current, via: end.via });
      }
      setRunning(null);
      setActiveStep(null);
      requestAnimationFrame(() => launcherRef.current?.focus());
    },
  };
}
