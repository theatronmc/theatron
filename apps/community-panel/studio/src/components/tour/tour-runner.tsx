"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { EVENTS, STATUS, useJoyride, type Options, type Props } from "react-joyride";
import type { TourDismissal } from "./tour-events";
import { TourStep } from "./tour-step";
import type { RunningTourStep, TourEnd } from "./use-guided-tour";

// Above the app's own layers (dialogs sit at 50, popovers at 120 but cannot open under the overlay)
// and under the policy wall at 100.
const OPTIONS: Partial<Options> = {
  zIndex: 90,
  skipBeacon: true,
  blockTargetInteraction: true,
  // Esc is ours, so the dismissal is recorded as one.
  dismissKeyAction: false,
  overlayClickAction: false,
  closeButtonAction: "skip",
  // Every target sits in the fixed app shell: nothing to scroll to, so no smooth scroll to disable.
  skipScroll: true,
  targetWaitTimeout: 0,
  spotlightPadding: -8,
  spotlightRadius: 16,
  overlayColor: "var(--scrim)",
};

const STYLES: Props["styles"] = {
  floater: { filter: "none" },
  spotlight: { stroke: "var(--ring)", strokeWidth: 2 },
};

const DIALOG = '[role="dialog"], [role="alertdialog"]';

function opensDialog(node: Node): boolean {
  return (
    node instanceof HTMLElement &&
    !node.closest("#react-joyride-portal") &&
    (node.matches(DIALOG) || !!node.querySelector(DIALOG))
  );
}

/** Loaded with `next/dynamic` only when a tour starts. */
export default function TourRunner({
  steps,
  onStepViewed,
  onEnd,
}: {
  steps: RunningTourStep[];
  onStepViewed: (index: number) => void;
  onEnd: (end: TourEnd) => void;
}) {
  const t = useTranslations("Tour");
  const via = useRef<TourDismissal>("skip");
  const { controls, Tour } = useJoyride({
    run: true,
    continuous: true,
    options: OPTIONS,
    styles: STYLES,
    floatingOptions: { hideArrow: true, shiftOptions: { crossAxis: true, padding: 12 } },
    tooltipComponent: TourStep,
    locale: {
      back: t("back"),
      close: t("skip"),
      last: t("done"),
      next: t("next"),
      nextWithProgress: t("next"),
      open: t("launcher"),
      skip: t("skip"),
    },
    steps: steps.map((step) => ({
      target: `[data-tour="${step.target}"]`,
      placement: step.placement,
      title: step.title,
      content: step.body,
    })),
    onEvent: (event) => {
      if (event.type === EVENTS.TOOLTIP) onStepViewed(event.index);
      if (event.type === EVENTS.TOUR_END)
        onEnd(event.status === STATUS.FINISHED ? { finished: true } : { finished: false, via: via.current });
    },
  });

  useEffect(() => {
    const stop = (reason: TourDismissal) => {
      via.current = reason;
      controls.skip();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      stop("esc");
    };
    // A dialog or the command palette opening means the author moved on.
    const observer = new MutationObserver((records) => {
      if (records.some((record) => [...record.addedNodes].some(opensDialog))) stop("dialog");
    });
    document.addEventListener("keydown", onKeyDown, true);
    observer.observe(document.body, { childList: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      observer.disconnect();
    };
  }, [controls]);

  return Tour;
}
