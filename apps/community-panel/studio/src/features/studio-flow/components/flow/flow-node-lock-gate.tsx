"use client";

import type { ReactNode } from "react";
import { useWorkspaceLimits } from "@/components/auth/workspace-limits";
import { useFlowNodeLock } from "@/features/studio-flow/hooks/use-flow-node-lock";

export function FlowNodeLockGate({ nodeType, children }: Readonly<{ nodeType: string; children: ReactNode }>) {
  const lock = useFlowNodeLock()(nodeType);
  const NodeLimit = useWorkspaceLimits()?.NodeLimit;
  return (
    <>
      {lock &&
        (NodeLimit && lock.presentable ? (
          <NodeLimit {...lock} />
        ) : (
          <p role="status" className="mb-4">
            {lock.reason}
          </p>
        ))}
      {children}
    </>
  );
}
