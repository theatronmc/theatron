import type { ReactNode } from "react";

const STANDARD_CONTENT_CLASSES =
  "mx-auto w-full has-[.workspace-centered]:my-auto has-[[data-fill=page]]:flex has-[[data-fill=page]]:flex-1 has-[[data-fill=page]]:flex-col px-4 py-8 sm:px-8 sm:py-10 lg:px-12";

function ScrollingWorkspacePresentation({
  children,
  maxWidth,
}: Readonly<{
  children: ReactNode;
  maxWidth: "max-w-[1400px]" | "max-w-[1600px]";
}>) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className={`${STANDARD_CONTENT_CLASSES} ${maxWidth}`}>{children}</div>
      <div aria-hidden className="h-24 shrink-0 lg:hidden" />
    </div>
  );
}

export function StandardWorkspacePresentation({ children }: Readonly<{ children: ReactNode }>) {
  return <ScrollingWorkspacePresentation maxWidth="max-w-[1400px]">{children}</ScrollingWorkspacePresentation>;
}

export function WideWorkspacePresentation({ children }: Readonly<{ children: ReactNode }>) {
  return <ScrollingWorkspacePresentation maxWidth="max-w-[1600px]">{children}</ScrollingWorkspacePresentation>;
}

export function ImmersiveWorkspacePresentation({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="mx-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden">{children}</div>;
}
