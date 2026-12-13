import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  asyncDataLoaderFeature,
  hotkeysCoreFeature,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import {
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  LoaderCircle,
} from "lucide-react";
import { cn } from "./utils";
import { Presence } from "./motion";

export interface FileTreeEntry {
  id: string;
  name: string;
  folder: boolean;
}

/** The tree's own words; the caller passes its language, English when it passes nothing. */
export interface FileTreeLabels {
  loading: string;
  noFolders: string;
  folderNotAvailable: string;
  /** Said after an error: how to try again. */
  tryAgain: string;
}
export const DEFAULT_FILE_TREE_LABELS: FileTreeLabels = {
  loading: "Loading…",
  noFolders: "No folders",
  folderNotAvailable: "Folder not available.",
  tryAgain: "Press Refresh to try again.",
};

/** Presentation and keyboard navigation only; the caller owns storage and authorization. */
export function FileTree({
  label,
  selectedId,
  loadChildren,
  onSelect,
  onOpen,
  labels = DEFAULT_FILE_TREE_LABELS,
}: {
  label: string;
  selectedId: string;
  loadChildren: (id: string) => Promise<FileTreeEntry[]>;
  onSelect: (entry: FileTreeEntry) => void;
  onOpen: (entry: FileTreeEntry) => void;
  labels?: FileTreeLabels;
}) {
  const [error, setError] = useState<string | null>(null);
  const [rootLoading, setRootLoading] = useState(true);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const tree = useTree<FileTreeEntry>({
    rootItemId: "",
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().folder,
    createLoadingItemData: () => ({
      id: "",
      name: labels.loading,
      folder: false,
    }),
    dataLoader: {
      getItem: () => ({ id: "", name: label, folder: true }),
      getChildrenWithData: async (id) => {
        try {
          const children = await loadChildren(id);
          return children.map((data) => ({ id: data.id, data }));
        } catch (cause) {
          if (alive.current)
            setError(
              cause instanceof Error
                ? cause.message
                : labels.folderNotAvailable,
            );
          return [];
        } finally {
          if (alive.current && id === "") setRootLoading(false);
        }
      },
    },
    onPrimaryAction: (item) => {
      const entry = item.getItemData();
      onSelect(entry);
    },
    features: [asyncDataLoaderFeature, hotkeysCoreFeature],
  });
  useEffect(() => {
    const parts = selectedId.split("/");
    const ancestors = parts
      .slice(0, -1)
      .map((_, index) => parts.slice(0, index + 1).join("/"));
    if (ancestors.length)
      tree.setState((state) => ({
        ...state,
        expandedItems: [
          ...new Set([...(state.expandedItems ?? []), ...ancestors]),
        ],
      }));
  }, [selectedId, tree]);
  return (
    <div>
      {/* One grid cell: the copy that is leaving overlaps the one arriving instead of pushing it. */}
      <div className="grid [&>*]:[grid-area:1/1]">
        <Presence show={!!error} enter="fade">
          <p role="alert" className="mb-3 text-sm text-status-warning">
            {error} {labels.tryAgain}
          </p>
        </Presence>
        <Presence show={rootLoading} enter="fade">
          <p role="status" className="px-3 py-4 text-sm text-muted-foreground">
            {labels.loading}
          </p>
        </Presence>
        {!rootLoading && !error && tree.getItems().length === 0 && (
          <p className="px-3 py-4 text-sm text-muted-foreground">
            {labels.noFolders}
          </p>
        )}
      </div>
      <div
        {...tree.getContainerProps()}
        aria-label={label}
        // Folders that open bring their children in one after the other (by place among siblings).
        className="stagger-children max-h-[60vh] overflow-auto"
      >
        {tree.getItems().map((item) => {
          const entry = item.getItemData();
          const Icon = item.isLoading()
            ? LoaderCircle
            : entry.folder
              ? item.isExpanded()
                ? FolderOpen
                : Folder
              : File;
          return (
            <button
              {...item.getProps()}
              key={item.getId()}
              type="button"
              aria-selected={selectedId === entry.id}
              onDoubleClick={() => {
                if (!entry.folder) onOpen(entry);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !entry.folder) {
                  event.preventDefault();
                  onOpen(entry);
                }
              }}
              className={cn(
                "flex w-full min-w-0 items-center gap-3 rounded-xs py-3 pr-3 text-left text-base outline-none hover:bg-surface-raised focus-visible:ring-2 focus-visible:ring-primary",
                selectedId === entry.id && "bg-primary/10 text-foreground",
              )}
              style={
                {
                  paddingLeft: 12 + item.getItemMeta().level * 20,
                  "--stagger-index": item.getItemMeta().posInSet,
                } as CSSProperties
              }
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  "size-4 shrink-0 transition-transform",
                  !entry.folder && "invisible",
                  item.isExpanded() && "rotate-90",
                )}
              />
              <Icon
                aria-hidden
                className={cn(
                  "size-[22px] shrink-0",
                  item.isLoading() && "animate-spin",
                  entry.folder && "text-primary",
                )}
              />
              <span className="truncate">{entry.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
