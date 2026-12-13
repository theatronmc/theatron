"use client";

import { useCallback, useMemo } from "react";
import { apiFetch, apiRequest } from "@/lib/api-transport";
import { useAuth } from "@/lib/auth";
import { useWorkspaceScope } from "@/lib/workspace-scope";

export {
  ApiError,
  apiFetch,
  apiRequest,
  type ApiFetchContext,
} from "@/lib/api-transport";

type ApiInit = Omit<RequestInit, "method" | "body">;

/**
 * The engine client bound to the current workspace and auth session. Callable as the transport
 * (`api<T>(path, init)`) and with one helper per verb: a body is sent as JSON (a `FormData` as is).
 */
export interface Api {
  <T>(path: string, init?: RequestInit): Promise<T>;
  get<T>(path: string, init?: ApiInit): Promise<T>;
  post<T>(path: string, body?: unknown, init?: ApiInit): Promise<T>;
  patch<T>(path: string, body?: unknown, init?: ApiInit): Promise<T>;
  delete<T>(path: string, init?: ApiInit): Promise<T>;
}

function encodeBody(body: unknown): BodyInit | undefined {
  if (body === undefined) return undefined;
  return typeof FormData !== "undefined" && body instanceof FormData ? body : JSON.stringify(body);
}

/** The `Api` over a transport `call`: the per-verb helpers all go through it. */
export function withVerbs(call: <T>(path: string, init?: RequestInit) => Promise<T>): Api {
  const withBody = (method: string) => <T>(path: string, body?: unknown, init?: ApiInit) =>
    call<T>(path, { ...init, method, body: encodeBody(body) });
  return Object.assign(call, {
    get: <T>(path: string, init?: ApiInit) => call<T>(path, { ...init, method: "GET" }),
    post: withBody("POST"),
    patch: withBody("PATCH"),
    delete: <T>(path: string, init?: ApiInit) => call<T>(path, { ...init, method: "DELETE" }),
  }) as Api;
}

/** Bind the provider-independent transport to the current workspace and auth session. */
export function useApi(): Api {
  const { activeTenant } = useAuth();
  const scope = useWorkspaceScope();
  const tenantId = scope.isSupportMode ? null : activeTenant;
  const supportTenantId = scope.isSupportMode ? scope.tenantId : null;
  return useMemo(() => {
    const call = <T>(path: string, init?: RequestInit) =>
      apiFetch<T>(path, init, {
        tenantId,
        supportTenantId,
        onSupportUnavailable: scope.terminateSupportMode,
        onTerminalAuth: scope.exitSupportMode,
      });
    return withVerbs(call);
  }, [scope.exitSupportMode, scope.terminateSupportMode, supportTenantId, tenantId]);
}

export function useApiRequest(): (
  path: string,
  init?: RequestInit,
) => Promise<Response> {
  const { activeTenant } = useAuth();
  const scope = useWorkspaceScope();
  const tenantId = scope.isSupportMode ? null : activeTenant;
  const supportTenantId = scope.isSupportMode ? scope.tenantId : null;
  return useCallback(
    (path: string, init?: RequestInit) =>
      apiRequest(path, init, {
        tenantId,
        supportTenantId,
        onSupportUnavailable: scope.terminateSupportMode,
        onTerminalAuth: scope.exitSupportMode,
      }),
    [
      scope.exitSupportMode,
      scope.terminateSupportMode,
      supportTenantId,
      tenantId,
    ],
  );
}
