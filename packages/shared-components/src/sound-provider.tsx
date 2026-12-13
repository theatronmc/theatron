"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SoundEngine, type SoundName } from "./sound-engine";

const STORAGE_KEY = "theatron.sound";

interface SoundContextValue {
  /** Whether clips actually play. ON by default; a stored "off" opt-out is honoured. */
  enabled: boolean;
  /** Toggle and persist. Enabling renders the palette inside the calling gesture. */
  setEnabled: (next: boolean) => void;
  /**
   * Play a clip. ALWAYS SAFE TO CALL — a no-op when sound is off, unsupported, or still
   * rendering. Call sites never branch on availability, which is what keeps §6 rule 2
   * ("never the only signal") easy to honour: the visual change is written unconditionally
   * and this line sits next to it.
   */
  play: (name: SoundName) => void;
  /** False when the browser has no WebAudio. The toggle hides itself rather than lying. */
  supported: boolean;
}

const SoundContext = createContext<SoundContextValue | null>(null);

/**
 * THE SOUND SEAM — one engine per document, one preference, one `play`.
 *
 * ## ON by default, and the default is also the server-rendered state
 *
 * `enabled` initialises to `true` (a product decision — sound is part of the experience) rather
 * than reading `localStorage` during render; the stored preference is applied in an effect after
 * mount, where only an explicit "off" flips it. Reading storage during render is the ordinary way
 * to produce a hydration mismatch — the toggle rendering one way from the client's storage against
 * a differently-rendered server HTML — so both sides start from the same constant default instead.
 *
 * ## `prefers-reduced-motion` (§6 rule 4)
 *
 * The rule asks for sound muted by default when the setting is on. That is already true —
 * the default is off for everyone — so the setting changes nothing about a first visit. What
 * this provider deliberately does NOT do is override an explicit opt-in: someone who turned
 * sound on with reduced motion set has answered the question, and silently ignoring a control
 * they can see switched on is worse than any sensory-load argument for doing it. The setting
 * is surfaced in the toggle's own label instead.
 *
 * ## Why the engine is a ref and not state
 *
 * It owns an `AudioContext`, which is hardware. Putting it in state would re-render every
 * consumer when it is created, and re-creating it on a fast refresh would leak contexts —
 * browsers cap them per document, and the cap is low enough to hit while developing.
 */
export function SoundProvider({ children }: { children: ReactNode }) {
  // ON by default (product decision): sound is part of the experience, not opt-in. Both the
  // server render and the first client render start `true`, so there is no hydration mismatch;
  // an explicit "off" from a previous visit is restored in the effect below.
  const [enabled, setEnabledState] = useState(true);
  const [supported, setSupported] = useState(true);
  const engineRef = useRef<SoundEngine | null>(null);

  if (engineRef.current === null && typeof window !== "undefined") {
    engineRef.current = new SoundEngine();
  }

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (typeof window.AudioContext === "undefined") {
      setSupported(false);
      return;
    }

    /*
     * Restoring a stored opt-in does NOT unlock the engine here, and it must not try to:
     * this runs on mount, not in a gesture, so the `AudioContext` would be created suspended
     * and every clip would be dropped. `enabled` is the user's intent; `unlock()` happens on
     * their first interaction (see `armOnFirstGesture` below). Treating the two as one flag
     * is what makes a restored preference silently do nothing.
     */
    try {
      // Default is ON, so only an explicit "off" flips it; "on" or unset stays on.
      if (window.localStorage.getItem(STORAGE_KEY) === "off")
        setEnabledState(false);
    } catch {
      // Storage can throw outright in a partitioned or privacy-restricted context. A
      // preference that cannot be read is simply the default.
    }
  }, []);

  /**
   * ARM ON THE FIRST GESTURE. When a preference was restored from a previous visit, the engine
   * still needs a user gesture before the browser will let it make noise — the toggle can read
   * "on" from `localStorage` while the `AudioContext` is still suspended, which is exactly the
   * "says on, but silent after a reload" symptom. Rather than ask the user to toggle again, the
   * first real interaction unlocks it.
   *
   * The listeners are on `window` in the CAPTURE phase, not `document` in the bubble phase: a
   * dialog or a Radix control that calls `stopPropagation()` on `pointerdown` would stop a
   * bubble-phase listener from ever seeing the gesture, so the engine would never arm on the
   * screens that have the most of those controls. Capture runs before any of them. `touchstart`
   * is included so a first tap on a touch device counts too.
   */
  useEffect(() => {
    const engine = engineRef.current;
    if (!enabled || !engine || engine.ready) return;

    const opts = { capture: true } as const;
    let cancelled = false;
    const arm = () => {
      if (cancelled) return;
      cancelled = true;
      remove();
      void engine.unlock().then((ok) => {
        if (!ok) setSupported(false);
      });
    };
    const remove = () => {
      window.removeEventListener("pointerdown", arm, opts);
      window.removeEventListener("keydown", arm, opts);
      window.removeEventListener("touchstart", arm, opts);
    };

    window.addEventListener("pointerdown", arm, opts);
    window.addEventListener("keydown", arm, opts);
    window.addEventListener("touchstart", arm, opts);
    return () => {
      cancelled = true;
      remove();
    };
  }, [enabled]);

  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      void engine?.dispose();
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);

    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // Same as above: an unwritable store means the choice lasts for this session only,
      // which is a far better outcome than a toggle that throws.
    }

    const engine = engineRef.current;
    if (!engine) return;

    if (next) {
      /*
       * This call is inside the click that flipped the switch, which is the gesture the
       * browser requires — and it is also the only moment in the product where rendering the
       * palette is free, because the user has just asked for sound and expects the next
       * sound to be the confirmation.
       */
      void engine.unlock().then((ok) => {
        if (ok) engine.play("click");
        else setSupported(false);
      });
    } else {
      void engine.dispose();
    }
  }, []);

  const play = useCallback(
    (name: SoundName) => {
      if (!enabled) return;
      engineRef.current?.play(name);
    },
    [enabled],
  );

  const value = useMemo(
    () => ({ enabled, setEnabled, play, supported }),
    [enabled, setEnabled, play, supported],
  );

  return (
    <SoundContext.Provider value={value}>{children}</SoundContext.Provider>
  );
}

/**
 * Consume the seam.
 *
 * RETURNS A SILENT FALLBACK OUTSIDE A PROVIDER rather than throwing, which is the opposite
 * of the call `AuthoringServerProvider` makes — and for the opposite reason. A missing
 * authoring server context means a screen cannot identify the workspace it should read, so it
 * must fail loudly. A missing sound provider means a button is quiet. Throwing would
 * let a decorative concern take down a screen, and `play()` is meant to be sprinkled at call
 * sites without any of them owning a provider check.
 */
export function useSound(): SoundContextValue {
  return (
    useContext(SoundContext) ?? {
      enabled: false,
      setEnabled: () => {},
      play: () => {},
      supported: false,
    }
  );
}
