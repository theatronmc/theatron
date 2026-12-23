import { useEffect, useId, useRef } from "react";
import { useIsMobile } from "@/components/ui/use-mobile";
import { useResponsiveOpen } from "@/hooks/use-responsive-open";

export function useFlowPagesPanel(touring: boolean) {
  const narrow = useIsMobile();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const { wideOpen, narrowOpen, setOpen, setNarrowOpen } = useResponsiveOpen(!narrow);
  const focusTrigger = () => requestAnimationFrame(() => trigger.current?.focus());

  useEffect(() => {
    if (!narrow || !narrowOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setNarrowOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [narrow, narrowOpen, setNarrowOpen]);

  return {
    id,
    trigger,
    narrow,
    open: narrow ? narrowOpen : wideOpen || touring,
    wideOpen: wideOpen || touring,
    narrowOpen,
    show() {
      setOpen(true);
      requestAnimationFrame(() => document.getElementById(id)?.querySelector("input")?.focus({ preventScroll: true }));
    },
    hide() {
      setOpen(false);
      focusTrigger();
    },
    hideDrawer() {
      if (!narrow || !narrowOpen) return;
      setNarrowOpen(false);
      focusTrigger();
    },
  };
}
