"use client";

import { Suspense } from "react";
import { WideWorkspacePresentation } from "@/components/ui/workspace-presentation";
import {
  STORE_CURRENCY,
  StoreConnection,
  StoreConnectionNotice,
  StoreProductState,
  StoreScreen,
  useStoreHolding,
} from "@/features/store/public";

export default function StorePage() {
  const holding = useStoreHolding();
  return (
    <WideWorkspacePresentation>
      <StoreScreen
        holding={holding}
        // A self-hosted engine sells in euros only.
        currencies={[STORE_CURRENCY]}
        details={StoreProductState}
        notice={({ name }) => <StoreConnectionNotice storeName={name} />}
        aside={({ name }) => (
          <Suspense>
            <StoreConnection storeName={name} />
          </Suspense>
        )}
      />
    </WideWorkspacePresentation>
  );
}
