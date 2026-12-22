"use client";

import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { Compass } from "lucide-react";
import { useTranslations } from "next-intl";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { DisabledReason } from "@/components/ui/disabled-reason";
import { TourInvite } from "./tour-invite";
import type { GuidedTour } from "./use-guided-tour";

const TourRunner = dynamic(() => import("./tour-runner"), { ssr: false });

/**
 * "Show me around": the label gives way to the icon below `lg`. `disabledReason` says why it cannot start.
 *
 * @public
 */
export function TourLauncher({ tour, disabledReason }: Readonly<{ tour: GuidedTour; disabledReason?: string }>) {
  const t = useTranslations("Tour");
  if (!tour.visible) return null;
  return (
    <DisabledReason reason={disabledReason}>
      <Button
        ref={tour.launcherRef}
        variant="outline"
        size="sm"
        aria-label={t("launcher")}
        title={t("launcher")}
        disabled={!!disabledReason}
        onClick={tour.start}
      >
        <Compass aria-hidden />
        <span className="hidden lg:inline">{t("launcher")}</span>
      </Button>
    </DisabledReason>
  );
}

/** The invite and the running tour; the screen renders it once, wherever it likes. */
export function TourLayer({ tour }: Readonly<{ tour: GuidedTour }>) {
  return (
    <>
      {/* Anchor the invite to the viewport even inside a transformed route transition. */}
      {typeof document !== "undefined" &&
        createPortal(
          <Presence
            show={Boolean(tour.invite)}
            className="fixed bottom-20 left-3 z-40 lg:bottom-6 lg:left-[calc(var(--rail-width)+0.75rem)]"
          >
            {tour.invite ? (
              <TourInvite {...tour.invite} onAccept={tour.acceptInvite} onDismiss={tour.dismissInvite} />
            ) : null}
          </Presence>,
          document.body,
        )}
      {tour.steps ? <TourRunner steps={tour.steps} onStepViewed={tour.onStepViewed} onEnd={tour.onEnd} /> : null}
    </>
  );
}
