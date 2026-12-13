import type { ReactNode } from "react";

const STANDARD_CONTENT_CLASSES =
  "mx-auto w-full has-[.workspace-centered]:my-auto px-4 py-8 sm:px-8 sm:py-10 lg:px-12";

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
