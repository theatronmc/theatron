import type { CSSProperties } from "react";

export function alignsRight(meta: object | undefined) {
  return (meta as { align?: string } | undefined)?.align === "right";
}

export function staggerStyle(enabled: boolean, index: number): CSSProperties | undefined {
  return enabled ? ({ "--stagger-index": index } as CSSProperties) : undefined;
}
