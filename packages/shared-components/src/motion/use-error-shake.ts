"use client";

import { useCallback, useEffect, useRef } from "react";
import { motionMs } from "./motion-ms";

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
 * Shakes the element `resolveTarget` returns when a field is refused. Without `submitCount`, a new non-empty
 * `message` is the refusal. With `submitCount` (react-hook-form's `formState.submitCount`), only a
 * submit that leaves the field invalid is, however often the message changes in between. A message
 * already there on mount, or a count already past zero, never shakes.
 */
export function useShakeOnRefusal(resolveTarget: () => HTMLElement | null, message: string, submitCount?: number) {
  const replay = useShakeReplay();
  const seen = useRef({ message, submitCount: submitCount ?? 0 });

  useEffect(() => {
    const previous = seen.current;
    seen.current = { message, submitCount: submitCount ?? 0 };
    const refused =
      submitCount === undefined
        ? message !== "" && message !== previous.message
        : submitCount > previous.submitCount && message !== "";
    if (refused) replay(resolveTarget());
  }, [message, submitCount, replay, resolveTarget]);
}
