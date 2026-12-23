import { useState } from "react";

export function useResponsiveOpen(wide: boolean, initial = { wide: true, narrow: false }) {
  const [wideOpen, setWideOpen] = useState(initial.wide);
  const [narrowOpen, setNarrowOpen] = useState(initial.narrow);
  return {
    open: wide ? wideOpen : narrowOpen,
    wideOpen,
    narrowOpen,
    setOpen: wide ? setWideOpen : setNarrowOpen,
    setNarrowOpen,
  };
}
