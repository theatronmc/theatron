import type { ReactNode } from "react";
import { cn } from "@/components/ui/utils";
import type { useFlowPagesPanel } from "@/features/studio-flow/components/flow/book/use-flow-pages-panel";

export function FlowPagesFrame({
  panel,
  children,
}: Readonly<{ panel: ReturnType<typeof useFlowPagesPanel>; children: ReactNode }>) {
  return (
    <>
      {panel.narrowOpen ? (
        <div
          aria-hidden
          data-slot="flow-pages-scrim"
          className="bg-scrim absolute inset-0 z-30 md:hidden"
          onClick={panel.hide}
        />
      ) : null}
      <div
        className={cn(
          "absolute inset-y-3 left-3 z-40 flex",
          !panel.narrowOpen && "max-md:invisible",
          panel.wideOpen ? "md:relative md:inset-auto md:z-auto md:my-3 md:ml-2" : "md:invisible",
        )}
      >
        {children}
      </div>
    </>
  );
}
