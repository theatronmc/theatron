"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type InfiniteData, useQueryClient } from "@tanstack/react-query";
import type {
  CompositionComponentDetail,
  FlowVariableSummary,
  FlowVariablesCatalogProjection,
} from "@apeyron-engineering/shared-types";
import { useApi } from "@/lib/api-client";
import { useAuthoringNavigation } from "@/hooks/use-authoring-navigation";
import { flowVariablesCatalogQueryOptions, useFlowVariablesCatalog, useFlowVariableDetail } from "@/features/studio-flow/api/flow-variables";
import {
  useCreateCompositionComponent,
  useDeleteCompositionComponent,
  useServerComposition,
  useUpdateCompositionComponent,
  useFlowBookNavigation,
  flowBookNodeHref,
} from "@/features/authoring-kernel/public";
import { useDispatchIntent } from "@/api/control-intents";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerLink } from "@/api/server-runtime";
import { toast } from "sonner";
import { useServerActionBarPlacement } from "@/components/navigation/server-save-guard";
import { FlowVariablesWorkspace } from "./flow-variables-workspace";
import {
  canResetVariableState,
  variableStateResetOutcome,
  variableStateResetUnavailableReason,
} from "./variable-state-reset";

export function FlowVariablesScreen({ serverId }: { serverId: string }) {
  const t = useTranslations("FlowVariables");
  const tReset = useTranslations("FlowVariablesReset");
  const router = useRouter();
  const authoringNavigation = useAuthoringNavigation();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const composition = useServerComposition(serverId);
  const compositionId = composition.data?.id;
  const { isWorkspaceAdmin, isSupportMode } = useAuthorization();
  const canReset = canResetVariableState({ isWorkspaceAdmin, isSupportMode });
  const link = useServerLink(canReset ? serverId : undefined);
  const dispatchIntent = useDispatchIntent();
  const api = useApi();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(
    () => searchParams.get("search") ?? "",
  );
  const [type, setType] = useState(() => searchParams.get("type") ?? "");
  const [selectedVariableId, setSelectedVariableId] = useState<string | null>(
    null,
  );
  const create = useCreateCompositionComponent();
  const update = useUpdateCompositionComponent();
  const remove = useDeleteCompositionComponent();
  useServerActionBarPlacement("inline");

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      240,
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams.toString());
    setQueryParam(next, "search", debouncedSearch);
    setQueryParam(next, "type", type);
    next.delete("variableId");
    next.delete("scope");
    next.delete("provenance");
    if (next.toString() !== searchParams.toString()) {
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname);
    }
  }, [debouncedSearch, pathname, router, searchParams, type]);

  useEffect(() => {
    setSearch(searchParams.get("search") ?? "");
    setType(searchParams.get("type") ?? "");
  }, [searchParams]);

  const bookNavigation = useFlowBookNavigation(compositionId);
  const catalogParams = { search: debouncedSearch, type: type || undefined };
  const catalogOptions = flowVariablesCatalogQueryOptions(api, compositionId, catalogParams);
  // Use the untagged key to patch the InfiniteData cache entry.
  const catalogKey: readonly unknown[] = catalogOptions.queryKey;
  const catalog = useFlowVariablesCatalog(compositionId, catalogParams);
  const detail = useFlowVariableDetail(compositionId, selectedVariableId);

  const updateCatalog = (variable: CompositionComponentDetail) => {
    queryClient.setQueryData<InfiniteData<FlowVariablesCatalogProjection>>(
      catalogKey,
      (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                items: page.items.map((item) =>
                  item?.variable?.id === variable.id
                    ? { variable: variableSummary(variable) }
                    : item,
                ).filter(hasCatalogVariable),
              })),
            }
          : current,
    );
  };
  const removeFromCatalog = (id: string) => {
    queryClient.setQueryData<InfiniteData<FlowVariablesCatalogProjection>>(
      catalogKey,
      (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                items: page.items.filter(
                  (item) => hasCatalogVariable(item) && item.variable.id !== id,
                ),
              })),
            }
          : current,
    );
  };
  const projection = catalog.data
    ? {
        ...catalog.data.pages.at(-1)!,
        items: catalog.data.pages
          .flatMap((page) => page?.items ?? [])
          .filter(hasCatalogVariable),
      }
    : undefined;
  const selectVariable = useCallback((id: string) => {
    setSelectedVariableId(id);
  }, []);
  const clearSelectedVariable = useCallback(() => {
    setSelectedVariableId(null);
  }, []);

  if (composition.isError || (catalog.isError && !catalog.data)) {
    return (
      <p role="alert" className="p-6 text-sm">
        {t("catalog.loadFailed")}
      </p>
    );
  }
  if (!compositionId || !projection) {
    return (
      <p className="text-muted-foreground p-6 text-sm">{t("catalog.loading")}</p>
    );
  }

  return (
    <FlowVariablesWorkspace
      serverId={serverId}
      book={bookNavigation.data?.book}
      projection={projection}
      search={search}
      onSearch={setSearch}
      onNext={() => void catalog.fetchNextPage()}
      catalogLoading={catalog.isFetching}
      typeFilter={type}
      onTypeFilterChange={setType}
      selectedVariableId={selectedVariableId}
      detail={detail.data}
      detailLoading={detail.isFetching || detail.isPending}
      detailError={detail.error}
      onSelectVariable={selectVariable}
      onCloseInspector={clearSelectedVariable}
      onReloadDetail={() => {
        void detail.refetch();
      }}
      onOpenPage={(pageId) => {
        const chapterId =
          bookNavigation.data?.book?.body.pages.find(
            (page) => page.id === pageId,
          )?.chapterId ?? null;
        authoringNavigation.push(
          flowBookNodeHref(
            `/workspace/servers/${serverId}/studio/flow`,
            pageId,
            chapterId,
          ),
        );
      }}
      onSave={async (variable, input) => {
        const saved = await update.mutateAsync({
          id: variable.id,
          compositionId,
          input,
        });
        updateCatalog(saved);
        await detail.refetch();
        return saved;
      }}
      stateReset={
        canReset
          ? {
              unavailableReason: variableStateResetUnavailableReason(link.data, tReset),
              onReset: async (target) => {
                try {
                  const result = await dispatchIntent.mutateAsync({
                    serverId,
                    type: "story.variables.reset",
                    params: target ? { variableKey: target.key } : {},
                    awaitSettlement: true,
                  });
                  const outcome = variableStateResetOutcome(result, tReset);
                  if (outcome.ok) toast.success(outcome.message);
                  return outcome;
                } catch {
                  return { ok: false, message: tReset("failed") };
                }
              },
            }
          : undefined
      }
      onDelete={async (variable) => {
        await remove.mutateAsync({ id: variable.id, compositionId });
        removeFromCatalog(variable.id);
        clearSelectedVariable();
      }}
      onCreate={async (resource) => {
        const created = await create.mutateAsync({
          compositionId,
          input: {
            kind: resource.kind === "external" ? "external-value" : "variable",
            key: resource.key,
            label: resource.label,
            schemaVersion: 1,
            body: resource.body,
            authoringMetadata: { provenance: "manual" },
          },
        });
        const firstPage = await queryClient.fetchQuery(catalogOptions);
        queryClient.setQueryData<InfiniteData<FlowVariablesCatalogProjection>>(
          catalogKey,
          (current) =>
            current
              ? { ...current, pages: [firstPage, ...current.pages.slice(1)] }
              : current,
        );
        setSelectedVariableId(created.id);
        return created;
      }}
    />
  );
}

function variableSummary(
  variable: CompositionComponentDetail,
): FlowVariableSummary {
  return {
    id: variable.id,
    compositionId: variable.compositionId,
    kind: variable.kind as FlowVariableSummary["kind"],
    key: variable.key,
    label: variable.label,
    schemaVersion: variable.schemaVersion,
    lockVersion: variable.lockVersion,
    deletedAt: variable.deletedAt,
    createdAt: variable.createdAt,
    updatedAt: variable.updatedAt,
    body: variable.body as FlowVariableSummary["body"],
    authoringMetadata: variable.authoringMetadata,
  };
}

function setQueryParam(params: URLSearchParams, key: string, value: string) {
  if (value) params.set(key, value);
  else params.delete(key);
}

function hasCatalogVariable(
  item: { variable?: FlowVariableSummary } | null | undefined,
): item is { variable: FlowVariableSummary } {
  return !!item?.variable && typeof item.variable.id === "string";
}
