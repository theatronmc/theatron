"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SoundEngine, type SoundName } from "./sound-engine";

const STORAGE_KEY = "theatron.sound";

function readStoredSound(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeSound(value: "on" | "off"): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    return;
  }
}

interface SoundContextValue {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  play: (name: SoundName) => void;
  supported: boolean;
}

const SoundContext = createContext<SoundContextValue | null>(null);

export function SoundProvider({ children }: Readonly<{ children: ReactNode }>) {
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

    // Not a gesture: unlocking here would create the AudioContext suspended, so unlock waits for the first interaction below.
    if (readStoredSound() === "off") setEnabledState(false);
  }, []);

  /**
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

    storeSound(next ? "on" : "off");

    const engine = engineRef.current;
    if (!engine) return;

    if (next) {
      // Inside the click that flipped the switch: the browser requires a user gesture to unlock audio.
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

  const value = useMemo(() => ({ enabled, setEnabled, play, supported }), [enabled, setEnabled, play, supported]);

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

/** Outside a SoundProvider this returns a silent no-op value instead of throwing. */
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
