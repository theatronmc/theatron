"use client";

import { Suspense } from "react";
import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { StoreConnection, StoreScreen } from "@/features/store/public";

export default function StorePage() {
  return (
    <WideWorkspacePresentation>
      <StoreScreen
        aside={({ name }) => (
          <Suspense>
            <StoreConnection storeName={name} />
          </Suspense>
        )}
      />
    </WideWorkspacePresentation>
  );
}
