"use client";

import { Suspense } from "react";
import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { StoreCheckoutReturn } from "@/features/store/public";

export default function StoreCheckoutPage() {
  return (
    <WideWorkspacePresentation>
      <Suspense>
        <StoreCheckoutReturn />
      </Suspense>
    </WideWorkspacePresentation>
  );
}
