"use client";

import { Volume2, VolumeX } from "lucide-react";
import { useSound } from "./sound-provider";
import { cn } from "./utils";

/** The toggle's words as data; the caller passes its language, English when it passes nothing. */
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

/**
 * THE OPT-IN — §6 rule 1's other half.
 *
 * Sound being off by default is only defensible if turning it on is discoverable, so the
 * control lives in the header on every dashboard screen rather than behind a settings page.
 *
 * ## It renders nothing when WebAudio is missing
 *
 * A toggle that cannot change anything is worse than no toggle: it invites the user to
 * conclude the sound is broken rather than absent. `supported` goes false either because the
 * browser has no `AudioContext` or because rendering the palette failed, and both mean the
 * same thing to the person looking at the header.
 *
 * ## `aria-pressed`, not a checkbox
 *
 * This is a control that acts immediately on a persistent setting, which is exactly what a
 * toggle button is for. The accessible name carries the CURRENT state rather than the action
 * ("Sounds on" / "Sounds off"), because a screen reader announces name then state
 * and "Turn on sounds, pressed" is a sentence that contradicts itself.
 *
 * The icon is never the only carrier of that state — `aria-pressed` is, and the title
 * repeats it in words. §6 rule 2 is a rule about the whole interface, and a control that
 * reported its own state only by a glyph would break it at the first place it is stated.
 */
export function SoundToggle({
  labels = DEFAULT_SOUND_TOGGLE_LABELS,
}: {
  labels?: SoundToggleLabels;
}) {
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
      // The hover clip on the control that turns hover clips on is not a joke: it is the
      // only preview available before committing, and it does nothing while sound is off.
      onPointerEnter={() => play("hover")}
      className={cn(
        "flex size-13 shrink-0 items-center justify-center rounded-xs",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        enabled
          ? "text-primary"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {enabled ? (
        <Volume2 className="size-[26px]" aria-hidden />
      ) : (
        <VolumeX className="size-[26px]" aria-hidden />
      )}
    </button>
  );
}
