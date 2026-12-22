"use client";

import { Volume2, VolumeX } from "lucide-react";
import { useSound } from "./sound-provider";
import { cn } from "./utils";

export interface SoundToggleLabels {
  on: string;
  off: string;
  onTitle: string;
  offTitle: string;
}
export const DEFAULT_SOUND_TOGGLE_LABELS: SoundToggleLabels = {
  on: "Sounds on",
  off: "Sounds off",
  onTitle: "Sounds on — click to turn them off",
  offTitle: "Turn on interface sounds",
};

export function SoundToggle({ labels = DEFAULT_SOUND_TOGGLE_LABELS }: Readonly<{ labels?: SoundToggleLabels }>) {
  const { enabled, setEnabled, supported, play } = useSound();

  if (!supported) return null;

  const label = enabled ? labels.on : labels.off;

  return (
    <button
      type="button"
      data-sound-toggle
      aria-pressed={enabled}
      aria-label={label}
      title={enabled ? labels.onTitle : labels.offTitle}
      onClick={() => setEnabled(!enabled)}
      onPointerEnter={() => play("hover")}
      className={cn(
        "flex size-13 shrink-0 items-center justify-center rounded-xs",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        enabled ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {enabled ? <Volume2 className="size-[26px]" aria-hidden /> : <VolumeX className="size-[26px]" aria-hidden />}
    </button>
  );
}
