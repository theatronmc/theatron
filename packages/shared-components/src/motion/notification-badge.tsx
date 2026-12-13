"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";

export interface NotificationBadgeProps {
  show: boolean;
  /** Accessible text for the badge ("3 unread"); the visual dot is then `aria-hidden`. */
  label?: string;
  /** Slide and pop in when it mounts already showing. Off by default: a badge that was there is not news. */
  animateOnMount?: boolean;
  className?: string;
  /** The dot or count element. */
  children?: ReactNode;
}

/**
 * A small badge on top of a trigger (bell, inbox, button): it slides in diagonally and pops the dot
 * when `show` turns true, and closes softer when it turns false. The trigger must be
 * `position: relative`; the badge is anchored top-right and `className` (a `top-*` / `right-*`
 * utility) re-anchors it. A change of `children` (the count) never replays the entrance. While it
 * is hidden the last children stay rendered, so the close never empties the dot mid-fade.
 */
export function NotificationBadge({
  show,
  label,
  animateOnMount = false,
  className,
  children,
}: NotificationBadgeProps) {
  const [wasShown, setWasShown] = useState(show);
  const [armed, setArmed] = useState(animateOnMount);
  const lastChildren = useRef<ReactNode>(children);

  if (wasShown !== show) {
    setWasShown(show);
    setArmed(true);
  }

  useEffect(() => {
    if (show) lastChildren.current = children;
  });

  return (
    <span
      className={cn("t-badge", !armed && "is-static", className)}
      data-open={show ? "true" : "false"}
      aria-hidden={show ? undefined : true}
    >
      <span className="t-badge-dot" aria-hidden={label ? true : undefined}>
        {show ? children : lastChildren.current}
      </span>
      {show && label && <span className="sr-only">{label}</span>}
    </span>
  );
}
