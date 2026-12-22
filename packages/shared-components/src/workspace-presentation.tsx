import type { ReactNode } from "react";

/*
 * `[data-fill=page]` is a system state that takes the rest of the page's height (Studio's
 * `EmptyState fill`): while one is shown, the column grows to the viewport and becomes a flex
 * column, so the state can centre in what is left under the header. Each wrapper between the
 * column and the state carries `flex-1`.
 */
const STANDARD_CONTENT_CLASSES =
  "mx-auto w-full has-[.workspace-centered]:my-auto has-[[data-fill=page]]:flex has-[[data-fill=page]]:flex-1 has-[[data-fill=page]]:flex-col px-4 py-8 sm:px-8 sm:py-10 lg:px-12";

function ScrollingWorkspacePresentation({
  children,
  maxWidth,
}: {
  children: ReactNode;
  maxWidth: "max-w-[1400px]" | "max-w-[1600px]";
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className={`${STANDARD_CONTENT_CLASSES} ${maxWidth}`}>
        {children}
      </div>
      <div aria-hidden className="h-24 shrink-0 lg:hidden" />
    </div>
  );
}

/** The ordinary workspace column: naturally scrolling, padded and capped for readable tables. */
export function StandardWorkspacePresentation({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ScrollingWorkspacePresentation maxWidth="max-w-[1400px]">
      {children}
    </ScrollingWorkspacePresentation>
  );
}

/** The fleet landing column: standard scrolling and padding with its existing wider card cap. */
export function WideWorkspacePresentation({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ScrollingWorkspacePresentation maxWidth="max-w-[1600px]">
      {children}
    </ScrollingWorkspacePresentation>
  );
}

/** A full-bleed editor surface with the load-bearing flex/overflow chain and no mobile spacer. */
export function ImmersiveWorkspacePresentation({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      {children}
    </div>
  );
}
