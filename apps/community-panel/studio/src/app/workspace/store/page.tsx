"use client";

import { Suspense } from "react";
import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import { StoreBuy, StoreConnection, StoreScreen, useStoreHolding } from "@/features/store/public";

export default function StorePage() {
  const holding = useStoreHolding();
  return (
    <WideWorkspacePresentation>
      <StoreScreen
        holding={holding}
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
