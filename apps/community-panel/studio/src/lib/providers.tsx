"use client";

import { useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/lib/auth";
import { LocalWorkspaceScope } from "@/lib/workspace-scope";
import { createQueryClient } from "@/lib/react-query";
import { SoundProvider } from "@/components/ui/sound";
import { Toaster } from "@/components/ui/sonner";

export function Providers({ children }: Readonly<{ children: ReactNode }>) {
  const [client] = useState(() => createQueryClient());
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <LocalWorkspaceScope>
          <SoundProvider>{children}</SoundProvider>
          <Toaster />
        </LocalWorkspaceScope>
      </AuthProvider>
    </QueryClientProvider>
  );
}
