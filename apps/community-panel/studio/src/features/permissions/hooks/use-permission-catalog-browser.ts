"use client";

import type { PermissionCatalogItemView } from "@apeyron-engineering/shared-types";
import { useState } from "react";
import { useCuratedPermissionCatalog, usePermissionCatalog } from "@/features/permissions/api/permission-catalog";
import { useDebouncedValue } from "@/hooks/debounce";

export interface PermissionRoleEditorCatalogProps {
  curatedCatalogItems: PermissionCatalogItemView[];
  catalogItems: PermissionCatalogItemView[];
  catalogSearch: string;
  catalogOpen: boolean;
  catalogPending: boolean;
  catalogError: boolean;
  onCatalogOpenChange: (open: boolean) => void;
  onCatalogRetry: () => void;
  onCatalogSearchChange: (value: string) => void;
}

export function usePermissionCatalogBrowser(serverId: string, catalogRevision: string | null) {
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogBrowserOpen, setCatalogBrowserOpen] = useState(false);
  const catalogQuery = useDebouncedValue(catalogSearch.trim(), 275);
  const catalog = usePermissionCatalog(serverId, catalogQuery, catalogRevision);
  const curatedCatalog = useCuratedPermissionCatalog(serverId, catalogRevision, { enabled: catalogBrowserOpen });
  const searching = catalogSearch.trim().length > 0;

  const editorProps: PermissionRoleEditorCatalogProps = {
    curatedCatalogItems: curatedCatalog.data?.items ?? [],
    catalogItems: catalog.data?.items ?? [],
    catalogSearch,
    catalogOpen: catalogBrowserOpen,
    catalogPending: searching ? catalogSearch.trim() !== catalogQuery || catalog.isFetching : curatedCatalog.isFetching,
    catalogError: searching ? catalog.isError : curatedCatalog.isError,
    onCatalogOpenChange: (open) => {
      setCatalogBrowserOpen(open);
      if (!open) setCatalogSearch("");
    },
    onCatalogRetry: () => {
      if (catalogSearch.trim()) void catalog.refetch();
      else void curatedCatalog.refetch();
    },
    onCatalogSearchChange: setCatalogSearch,
  };

  const reset = () => {
    setCatalogBrowserOpen(false);
    setCatalogSearch("");
  };

  return { editorProps, reset };
}
