"use client";

import { createContext, useContext, type ComponentType } from "react";

const STUDIO_WORLD_PROVIDER = { owner: "studio-world", provider: "StudioWorldPortsProvider" };

/** Declares a renderer supplied by another feature at the Studio layout. */
export function createPort<Props extends object>(
  hook: string,
  { owner, provider }: { owner: string; provider: string } = STUDIO_WORLD_PROVIDER,
) {
  const PortContext = createContext<ComponentType<Props> | null>(null);
  function usePort(): ComponentType<Props> {
    const component = useContext(PortContext);
    if (!component) {
      throw new Error(`${hook}: no provider above. ${owner} provides it: mount ${provider} where the Studio composes.`);
    }
    return component;
  }
  return { Provider: PortContext.Provider, usePort };
}
