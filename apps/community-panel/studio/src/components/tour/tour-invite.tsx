"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** The one-time offer, non-modal: it takes no focus and blocks nothing. `TourLayer` places it, bottom left. */
export function TourInvite({
  title,
  body,
  onAccept,
  onDismiss,
}: Readonly<{
  title: string;
  body: string;
  onAccept: () => void;
  onDismiss: () => void;
}>) {
  const t = useTranslations("Tour");
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="glass shadow-float w-[360px] max-w-[calc(100vw-3rem)] rounded-[28px] p-6"
    >
      <h2 id={`${id}-title`} className="text-title-3">
        {title}
      </h2>
      <p className="text-body text-muted-foreground mt-2">{body}</p>
      <div className="mt-6 flex items-center gap-2">
        <Button size="sm" onClick={onAccept}>
          {t("launcher")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          {t("notNow")}
        </Button>
      </div>
    </section>
  );
}
