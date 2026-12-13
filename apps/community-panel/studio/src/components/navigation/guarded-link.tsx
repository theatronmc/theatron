"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";

/** Next Link with one unsaved-change decision before SPA navigation. */
export default function GuardedLink({
  ...props
}: ComponentProps<typeof NextLink>) {
  const guard = useServerNavigationGuard();
  if (!guard.dirty) return <NextLink {...props} />;
  return <DirtyGuardedLink {...props} requestTransition={guard.requestTransition} />;
}

function DirtyGuardedLink({
  href,
  replace,
  scroll,
  onNavigate,
  requestTransition,
  ...props
}: ComponentProps<typeof NextLink> & {
  requestTransition: ReturnType<
    typeof useServerNavigationGuard
  >["requestTransition"];
}) {
  const router = useRouter();

  return (
    <NextLink
      {...props}
      href={href}
      replace={replace}
      scroll={scroll}
      onNavigate={(event) => {
        onNavigate?.(event);
        if (typeof href !== "string") return;
        event.preventDefault();
        requestTransition(() => {
          if (replace) router.replace(href, { scroll });
          else router.push(href, { scroll });
        });
      }}
    />
  );
}
