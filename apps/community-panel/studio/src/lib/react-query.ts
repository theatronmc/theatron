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

/**
 * How the global toast words a failure, in the order it asks:
 *  - `silentError`: the caller shows the failure itself, so the global toast stays out of the way.
 *  - `errorMessage`: a translator for this endpoint's errors; a string wins, `undefined` falls through.
 *  - `errorFallback`: the sentence for a thrown value that is not an `Error`, instead of the generic one.
 * A `type`, not an `interface`: Register's `Record<string, unknown>` constraint rejects an interface.
 */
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

/** The options a hook lets its caller override: everything but the key and the fetcher. */
export type QueryConfig<T extends (...args: never[]) => unknown> = Omit<ReturnType<T>, "queryKey" | "queryFn">;

/** What a mutation hook's `mutate` takes: the fetcher's second parameter, after `api`; `void` when it has none. */
export type MutationVariables<F extends AnyAsyncFn> = Parameters<F> extends [unknown, infer V, ...unknown[]] ? V : void;

/**
 * The options a mutation hook lets its caller add: everything but the fetcher. `V` names the
 * variables when they are not the fetcher's second parameter.
 */
export type MutationConfig<F extends AnyAsyncFn, V = MutationVariables<F>> = Omit<
  UseMutationOptions<ApiFnReturnType<F>, Error, V>,
  "mutationFn"
>;

/**
 * A mutation callback that runs the hook's own (the invalidation) first and the caller's after it,
 * each awaited, so a caller's `onSuccess` adds to the hook's instead of replacing it.
 */
export function andThen<F extends (...args: never[]) => unknown>(
  own: ((...args: Parameters<F>) => unknown) | undefined,
  caller: F | undefined,
) {
  return async (...args: Parameters<F>) => {
    await own?.(...args);
    await caller?.(...args);
  };
}

/** The two fallback sentences of the global toast, in the Interface Language (`QueryProvider`). */
export interface ErrorToastCopy {
  generic: string;
  unreachable: string;
}

const ERROR_TOAST_ENGLISH: ErrorToastCopy = { generic: GENERIC_ERROR, unreachable: UNREACHABLE_ERROR };

/** The toast sentence: the endpoint's own translator, else the engine's message, else the fallback. */
function toastMessage(error: unknown, meta: ErrorMeta | undefined, { generic, unreachable }: ErrorToastCopy): string {
  return meta?.errorMessage?.(error) ?? errorMessage(error, meta?.errorFallback ?? generic, unreachable);
}

/** A function `refetchInterval` answers per query: `false` means the query is idle, not polling. */
function isPolling(interval: unknown, query: Query<unknown, unknown, unknown>): boolean {
  return Boolean(typeof interval === "function" ? interval(query) : interval);
}

/** Use silentError or a mutation onError to opt out of global error toasts. */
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
