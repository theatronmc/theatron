"use client";

import { Suspense } from "react";
import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { StoreBuy, StoreConnection, StoreScreen } from "@/features/store/public";

export default function StorePage() {
  return (
    <WideWorkspacePresentation>
      <StoreScreen
        detailsAction={(product, { name }) => <StoreBuy product={product} storeName={name} />}
        aside={({ name }) => (
          <Suspense>
            <StoreConnection storeName={name} />
          </Suspense>
        )}
      />
    </WideWorkspacePresentation>
  );
}
