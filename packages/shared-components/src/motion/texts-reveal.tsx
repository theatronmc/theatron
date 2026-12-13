"use client";

import {
  Children,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ElementType,
  type ReactNode,
} from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

export interface TextsRevealProps {
  /** Element rendered around the lines. */
  as?: ElementType;
  className?: string;
  /** Reveal on mount and whenever it turns true; fade out quietly when it turns false. */
  play?: boolean;
  /** Each direct child is one line, staggered in order. */
  children?: ReactNode;
}

type Phase = "hidden" | "shown" | "hiding";

/**
 * Stacked text lines entering with rhythm — a headline and its supporting line in a hero, an empty
 * state, an onboarding step. Each line rises through a blur, one `--stagger-stagger` after the
 * previous. Turning `play` off is a single quiet fade with no reverse reveal. Lines start
 * invisible until the effect runs, as in the snippet; under reduced motion they just appear.
 */
export function TextsReveal({ as = "div", className, play = true, children }: TextsRevealProps) {
  const Tag = as as "div";
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("hidden");

  useEffect(() => {
    if (!play) {
      setPhase((current) => (current === "shown" ? "hiding" : current));
      return;
    }
    void ref.current?.offsetHeight; // flush the hidden state so the class change below transitions
    setPhase("shown");
  }, [play]);

  useEffect(() => {
    if (phase !== "hiding") return;
    const id = setTimeout(() => setPhase("hidden"), motionMs("--stagger-hide-dur", 200));
    return () => clearTimeout(id);
  }, [phase]);

  return (
    <Tag
      ref={ref}
      className={cn("t-stagger", phase === "shown" && "is-shown", phase === "hiding" && "is-hiding", className)}
    >
      {Children.toArray(children).map((line, i) => (
        <span key={i} className="t-stagger-line" style={{ "--stagger-i": i } as CSSProperties}>
          {line}
        </span>
      ))}
    </Tag>
  );
}
