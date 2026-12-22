import type { ReactNode } from "react";
import Image from "next/image";

/**
 * An immersive workspace page: it owns its scroll inside `ImmersiveWorkspacePresentation`, with the
 * Minecraft poster behind the whole page under a darkening overlay and a vertical fade, so glass panels
 * read over it. The permissions workspace and the launcher and plugin download pages share it.
 *
 * `poster={false}` keeps the full-bleed surface and drops the picture: the store is full-bleed
 * because the shelf IS the page, and a poster behind a wall of product artwork fights it (owner,
 * 2026-09-23). The flex/overflow chain is load-bearing either way, which is why it lives here and
 * is not copied per page.
 */
export function ImmersivePage({ children, poster = true }: Readonly<{ children: ReactNode; poster?: boolean }>) {
  return (
    <main className="relative isolate flex min-h-0 flex-1 overflow-y-auto">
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
      <div className="flex min-h-full w-full flex-col gap-5 p-4 pb-32 sm:p-6 lg:p-8 xl:px-10">{children}</div>
    </main>
  );
}
