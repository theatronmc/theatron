"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { motionMs } from "./motion-ms";

/** Replays the shake on `el`: remove the class, force a reflow, add it back, and drop it when it ends. */
function useShakeReplay() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    clearTimeout(timer.current);
    el.classList.remove("is-shaking");
    el.getBoundingClientRect();
    el.classList.add("is-shaking");
    const shakeMs = motionMs("--shake-dur-a", 80) * 2 + motionMs("--shake-dur-b", 60) * 2;
    timer.current = setTimeout(() => el.classList.remove("is-shaking"), shakeMs + 20);
  }, []);
}

/**
 * The "this is wrong, try again" shake for an invalid field or a rejected PIN. Put `t-input` on the
 * element that owns the border (and `t-input-wrap` / `t-error-msg` around it for the message), attach
 * `ref`, and call `shake()` when validation fails. `shake()` only replays the movement: keep the
 * error colour and message on a separate `is-error` class driven by your own state, so the shake can
 * replay without flickering the error treatment.
 */
export function useErrorShake<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const replay = useShakeReplay();
  const shake = useCallback(() => replay(ref.current), [replay]);
  return { ref, shake };
}

/**
 * Shakes `ref` whenever `trigger` changes to a new truthy value, typically an `error` message that
 * arrives from a failed submit. A trigger already truthy on mount does not shake.
 */
export function useShakeOnChange(ref: RefObject<HTMLElement | null>, trigger: unknown) {
  const replay = useShakeReplay();
  const seen = useRef(trigger);

  useEffect(() => {
    if (trigger && !Object.is(seen.current, trigger)) replay(ref.current);
    seen.current = trigger;
  }, [ref, replay, trigger]);
}

/**
 * Shakes `ref` when a submit is refused: `submitCount` went up and the field is `invalid` in that
 * same commit. A field that turns invalid while typing (re-validation on change) never shakes, and
 * neither does a count already past zero on mount. Feed it react-hook-form's `formState.submitCount`.
 */
export function useShakeOnSubmit(ref: RefObject<HTMLElement | null>, submitCount: number, invalid: boolean) {
  const replay = useShakeReplay();
  const seen = useRef(submitCount);

  useEffect(() => {
    if (submitCount > seen.current && invalid) replay(ref.current);
    seen.current = submitCount;
  }, [ref, replay, submitCount, invalid]);
}
