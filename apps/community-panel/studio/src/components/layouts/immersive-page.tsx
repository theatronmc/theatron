import type { ReactNode } from "react";
import Image from "next/image";
import { cn } from "@/components/ui/utils";

export function ImmersivePage({
  children,
  poster = true,
  fitViewport = false,
}: Readonly<{ children: ReactNode; poster?: boolean; fitViewport?: boolean }>) {
  const content = (
    <div
      className={cn(
        "flex min-h-full w-full flex-col gap-5 p-4 pb-32 sm:p-6 lg:p-8 xl:px-10",
        fitViewport && "sm:pb-32 lg:h-full lg:min-h-min lg:pb-8",
      )}
    >
      {children}
    </div>
  );

  return (
    <main className={cn("relative isolate flex min-h-0 flex-1", fitViewport ? "overflow-hidden" : "overflow-y-auto")}>
      {poster ? (
        <div className="pointer-events-none absolute inset-0 -z-10">
          <Image
            src="/posters/app/mc-hero.png"
            alt=""
            fill
            priority
            quality={90}
            className="object-cover object-center"
            sizes="100vw"
          />
          <div className="absolute inset-0 bg-background/60" />
          <div className="absolute inset-0 bg-gradient-to-b from-background/15 via-background/60 to-background/95" />
        </div>
      ) : null}
      {fitViewport ? <div className="min-w-0 flex-1 overflow-y-auto">{content}</div> : content}
    </main>
  );
}
