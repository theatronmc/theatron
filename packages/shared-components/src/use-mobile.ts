import * as React from "react";

const MOBILE_BREAKPOINT = 768;

/**
 * Whether the viewport is narrower than `breakpoint` (default 768, the `md` edge).
 *
 * The argument exists for surfaces whose layout breaks somewhere else — the store's filter rail
 * appears at `lg`, so its bottom sheet has to take over below 1024, not below 768, or the two
 * would both be absent between them.
 */
export function useIsMobile(breakpoint = MOBILE_BREAKPOINT) {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < breakpoint);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < breakpoint);
    return () => mql.removeEventListener("change", onChange);
  }, [breakpoint]);

  return !!isMobile;
}
