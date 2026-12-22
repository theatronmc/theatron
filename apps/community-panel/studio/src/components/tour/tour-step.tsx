"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { TooltipRenderProps } from "react-joyride";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";

/** The Tour Step: the app's floating-panel recipe, with the library only choosing where it sits. */
export function TourStep({
  index,
  size,
  isLastStep,
  step,
  backProps,
  primaryProps,
  skipProps,
  tooltipProps,
}: Readonly<TooltipRenderProps>) {
  const t = useTranslations("Tour");
  const id = useId();
  return (
    <div
      {...tooltipProps}
      aria-labelledby={`${id}-progress ${id}-title`}
      aria-describedby={`${id}-body`}
      className="glass shadow-float text-foreground w-[360px] max-w-[calc(100vw-2rem)] rounded-[28px] p-6"
    >
      <div className="flex items-center gap-3">
        <div className="flex flex-1 gap-1" aria-hidden>
          {Array.from({ length: size }, (_, position) => (
            <span
              key={position}
              className={cn(
                "h-1 flex-1 rounded-full transition-colors",
                position <= index ? "bg-foreground/70" : "bg-foreground/20",
              )}
            />
          ))}
        </div>
        <span id={`${id}-progress`} className="text-caption text-muted-foreground tabular-nums">
          {t("progress", { current: index + 1, total: size })}
        </span>
      </div>
      {/* A new step fades its words in; the card and its progress stay where they are. */}
      <Presence key={index} show enter="fade">
        <h2 id={`${id}-title`} className="text-title-3 mt-4">
          {step.title}
        </h2>
        <p id={`${id}-body`} className="text-body text-muted-foreground mt-2">
          {step.content}
        </p>
      </Presence>
      <div className="mt-6 flex items-center gap-2">
        <Button {...skipProps} variant="ghost" size="sm" className="mr-auto">
          {t("skip")}
        </Button>
        {index > 0 ? (
          <Button {...backProps} variant="secondary" size="sm">
            {t("back")}
          </Button>
        ) : null}
        <Button {...primaryProps} size="sm">
          {isLastStep ? t("done") : t("next")}
        </Button>
      </div>
    </div>
  );
}
