import {
  MutationCache,
  QueryCache,
  QueryClient,
  type Query,
  type DefaultOptions,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage, GENERIC_ERROR, UNREACHABLE_ERROR } from "@/lib/error-message";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: ErrorMeta;
    mutationMeta: ErrorMeta;
  }
}

// A type, not an interface: Register's `Record<string, unknown>` constraint rejects an interface.
type ErrorMeta = {
  silentError?: boolean;
  errorMessage?: (error: unknown) => string | undefined;
  errorFallback?: string;
};

export const queryConfig = {
  queries: {
    refetchOnWindowFocus: false,
    retry: 1,
    staleTime: 0,
  },
} satisfies DefaultOptions;

type AnyAsyncFn = (...args: never[]) => Promise<unknown>;

export type ApiFnReturnType<F extends AnyAsyncFn> = Awaited<ReturnType<F>>;

export type QueryConfig<T extends (...args: never[]) => unknown> = Omit<ReturnType<T>, "queryKey" | "queryFn">;

export type MutationVariables<F extends AnyAsyncFn> = Parameters<F> extends [unknown, infer V, ...unknown[]] ? V : void;

export type MutationConfig<F extends AnyAsyncFn, V = MutationVariables<F>> = Omit<
  UseMutationOptions<ApiFnReturnType<F>, Error, V>,
  "mutationFn"
>;

export function andThen<F extends (...args: never[]) => unknown>(
  own: ((...args: Parameters<F>) => unknown) | undefined,
  caller: F | undefined,
) {
  return async (...args: Parameters<F>) => {
    await own?.(...args);
    await caller?.(...args);
  };
}

export interface ErrorToastCopy {
  generic: string;
  unreachable: string;
}

const ERROR_TOAST_ENGLISH: ErrorToastCopy = { generic: GENERIC_ERROR, unreachable: UNREACHABLE_ERROR };

function toastMessage(error: unknown, meta: ErrorMeta | undefined, { generic, unreachable }: ErrorToastCopy): string {
  return meta?.errorMessage?.(error) ?? errorMessage(error, meta?.errorFallback ?? generic, unreachable);
}

function isPolling(interval: unknown, query: Query<unknown, unknown, unknown>): boolean {
  return Boolean(typeof interval === "function" ? interval(query) : interval);
}

export function createQueryClient(copy: () => ErrorToastCopy = () => ERROR_TOAST_ENGLISH): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.meta?.silentError) return;
        if (query.state.data === undefined) return;
        if (query.observers.some((observer) => isPolling(observer.options.refetchInterval, query))) return;
        toast.error(toastMessage(error, query.meta, copy()), { id: query.queryHash });
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (mutation.meta?.silentError || mutation.options.onError) return;
        toast.error(toastMessage(error, mutation.meta, copy()));
      },
    }),
    defaultOptions: queryConfig,
  });
}
