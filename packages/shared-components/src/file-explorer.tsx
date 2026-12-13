import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ChevronRight,
  ExternalLink,
  File,
  Folder,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { Button } from "./button";
import {
  DEFAULT_FILE_TREE_LABELS,
  FileTree,
  type FileTreeLabels,
} from "./file-tree";
import { cn } from "./utils";
import { Presence } from "./motion";
import type { FormatLocale } from "@apeyron-engineering/shared-types";

export interface ExplorerEntry {
  name: string;
  path: string;
  kind: "directory" | "file";
  size: number | null;
  modifiedAt: string;
  action: "open" | "reveal" | null;
}
export interface ExplorerDirectory {
  entries: ExplorerEntry[];
  truncated: boolean;
}
function fileSize(bytes: number | null, locale: FormatLocale) {
  if (bytes === null) return "—";
  const unit = bytes >= 1024 * 1024 ? "MB" : bytes >= 1024 ? "KB" : "B";
  const divisor = unit === "MB" ? 1024 * 1024 : unit === "KB" ? 1024 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / divisor)} ${unit}`;
}
const modified = (value: string, locale: FormatLocale) =>
  new Date(value).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** The explorer's words as data; the caller passes its language, English when it passes nothing. */
export interface FileExplorerLabels {
  /** The region's accessible name. */
  region: string;
  title: string;
  refresh: string;
  showFolder: string;
  folders: string;
  folderPath: string;
  folderContents: string;
  name: string;
  size: string;
  modified: string;
  loading: string;
  emptyFolder: string;
  /** Said when the list was cut and the caller can reveal the folder. */
  partialWithReveal: string;
  partial: string;
  selectionDetails: string;
  openFile: string;
  showInFolder: string;
  itemsSelectFile: (count: number) => string;
  folderNotAvailable: string;
  fileNotAvailable: string;
  tree: Omit<FileTreeLabels, "folderNotAvailable">;
}
export const DEFAULT_FILE_EXPLORER_LABELS: FileExplorerLabels = {
  region: "Server file system",
  title: "Filesystem",
  refresh: "Refresh",
  showFolder: "Show folder",
  folders: "Server folders",
  folderPath: "Folder path",
  folderContents: "Folder contents",
  name: "Name",
  size: "Size",
  modified: "Modified",
  loading: "Loading…",
  emptyFolder: "Empty folder",
  partialWithReveal: "Partial list. Show folder to see every file.",
  partial: "Partial list: showing the first items in the folder.",
  selectionDetails: "Selection details",
  openFile: "Open file",
  showInFolder: "Show in folder",
  itemsSelectFile: (count) =>
    `${count} ${count === 1 ? "item" : "items"} · Select a file`,
  folderNotAvailable: "Folder not available.",
  fileNotAvailable: "File not available.",
  tree: {
    loading: DEFAULT_FILE_TREE_LABELS.loading,
    noFolders: DEFAULT_FILE_TREE_LABELS.noFolders,
    tryAgain: DEFAULT_FILE_TREE_LABELS.tryAgain,
  },
};

/**
 * Storage-independent explorer. All reads and external handoffs belong to the caller; without
 * `onReveal` the explorer is read-only and renders no handoff actions.
 */
export function FileExplorer({
  name,
  loadDirectory,
  onOpen,
  onReveal,
  labels = DEFAULT_FILE_EXPLORER_LABELS,
  locale = "en-US",
}: {
  name: string;
  loadDirectory: (path: string) => Promise<ExplorerDirectory>;
  onOpen?: (path: string) => Promise<void>;
  onReveal?: (path: string) => Promise<void>;
  labels?: FileExplorerLabels;
  /** The `Intl` locale sizes and dates are formatted with. */
  locale?: FormatLocale;
}) {
  const [path, setPath] = useState("");
  const [directory, setDirectory] = useState<ExplorerDirectory>({
    entries: [],
    truncated: false,
  });
  const [selection, setSelection] = useState<ExplorerEntry | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = useRef(loadDirectory);
  source.current = loadDirectory;
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    let current = true;
    setLoading(true);
    setSelection(null);
    setError(null);
    setDirectory({ entries: [], truncated: false });
    void source
      .current(path)
      .then((result) => {
        if (current) setDirectory(result);
      })
      .catch((cause) => {
        if (current)
          setError(
            cause instanceof Error
              ? cause.message
              : labels.folderNotAvailable,
          );
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [path, revision]);
  async function action(open: boolean, target: string) {
    const handoff = open ? onOpen : onReveal;
    if (busy || !handoff) return;
    setBusy(true);
    setError(null);
    try {
      await handoff(target);
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof Error ? cause.message : labels.fileNotAvailable,
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const parts = path ? path.split("/") : [];
  return (
    <section className="space-y-5" aria-label={labels.region}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{labels.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{name}</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw className="size-4" />
            {labels.refresh}
          </Button>
          {onReveal && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void action(false, path)}
            >
              <FolderOpen className="size-4" />
              {labels.showFolder}
            </Button>
          )}
        </div>
      </div>
      <div className="grid h-[calc(100dvh-200px-var(--workspace-bottom-inset,0px))] min-h-[360px] max-h-[800px] grid-cols-[minmax(150px,23%)_minmax(0,1fr)] overflow-hidden rounded-[28px] bg-surface">
        <aside
          className="min-w-0 bg-background/70 p-2.5 py-4"
          aria-label={labels.folders}
        >
          <FileTree
            key={revision}
            label={labels.folders}
            labels={{
              ...labels.tree,
              folderNotAvailable: labels.folderNotAvailable,
            }}
            selectedId={path}
            loadChildren={async (folder) => {
              const result = await source.current(folder);
              return result.entries
                .filter((entry) => entry.kind === "directory")
                .map((entry) => ({
                  id: entry.path,
                  name: entry.name,
                  folder: true,
                }));
            }}
            onSelect={(entry) => setPath(entry.id)}
            onOpen={() => {}}
          />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-col">
          <nav
            aria-label={labels.folderPath}
            className="flex min-h-16 flex-wrap items-center gap-2 px-5 py-4 text-base lg:px-8"
          >
            <button
              type="button"
              className={cn(
                "rounded-xs px-1 py-1 hover:text-primary focus-visible:outline-primary",
                path ? "text-muted-foreground" : "font-medium",
              )}
              onClick={() => setPath("")}
            >
              {name}
            </button>
            {parts.map((part, index) => (
              <span key={index} className="flex min-w-0 items-center gap-2">
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                <button
                  type="button"
                  className="truncate rounded-xs px-1 py-1 font-medium hover:text-primary"
                  onClick={() => setPath(parts.slice(0, index + 1).join("/"))}
                >
                  {part}
                </button>
              </span>
            ))}
          </nav>
          <Presence show={!!error} enter="fade">
            <p role="alert" className="px-6 py-3 text-sm text-status-warning">
              {error}
            </p>
          </Presence>
          <div className="min-h-0 flex-1 overflow-auto px-3 lg:px-5">
            <table
              className="w-full table-fixed text-left text-base"
              aria-label={labels.folderContents}
            >
              <thead className="text-sm text-muted-foreground">
                <tr>
                  <th className="w-[60%] px-3 py-3 font-medium md:w-[52%] 2xl:w-[64%]">
                    {labels.name}
                  </th>
                  <th className="px-3 py-3 font-medium md:w-[18%] 2xl:w-[16%]">
                    {labels.size}
                  </th>
                  <th className="hidden px-3 py-3 font-medium md:table-cell">
                    {labels.modified}
                  </th>
                </tr>
              </thead>
              {/* Each folder's rows rise in a turn apart (capped), so opening one reads as arriving. */}
              <tbody className="stagger-children">
                {!loading &&
                  directory.entries.map((entry, index) => {
                    const Icon = entry.kind === "directory" ? Folder : File;
                    return (
                      <tr
                        key={entry.path}
                        style={{ "--stagger-index": index } as CSSProperties}
                        className={cn(
                          "group cursor-pointer",
                          selection?.path === entry.path
                            ? "bg-primary/10"
                            : "hover:bg-surface-raised/60",
                        )}
                        onClick={() => setSelection(entry)}
                        onDoubleClick={() =>
                          entry.kind === "directory"
                            ? setPath(entry.path)
                            : void action(entry.action === "open", entry.path)
                        }
                      >
                        <td className="rounded-l-xs px-3">
                          <button
                            type="button"
                            className="flex w-full min-w-0 items-center gap-4 py-3 text-left outline-none focus-visible:text-primary"
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                if (entry.kind === "directory")
                                  setPath(entry.path);
                                else
                                  void action(
                                    entry.action === "open",
                                    entry.path,
                                  );
                              }
                            }}
                          >
                            <Icon
                              className={cn(
                                "size-[22px] shrink-0",
                                (entry.kind === "directory" ||
                                  selection?.path === entry.path) &&
                                  "text-primary",
                              )}
                            />
                            <span className="truncate">{entry.name}</span>
                          </button>
                        </td>
                        <td className="px-3 text-muted-foreground max-md:rounded-r-xs">
                          {fileSize(entry.size, locale)}
                        </td>
                        <td className="hidden truncate rounded-r-xs px-3 text-muted-foreground md:table-cell">
                          {modified(entry.modifiedAt, locale)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            {/* One grid cell: the copy that is leaving overlaps the one arriving instead of pushing it. */}
            <div className="grid [&>*]:[grid-area:1/1]">
              <Presence show={loading} enter="fade">
                <p role="status" className="p-3 text-sm text-muted-foreground">
                  {labels.loading}
                </p>
              </Presence>
              <Presence
                show={!loading && !error && directory.entries.length === 0}
                enter="fade"
              >
                <p className="p-3 text-sm text-muted-foreground">
                  {labels.emptyFolder}
                </p>
              </Presence>
            </div>
            {directory.truncated && (
              <p role="status" className="p-3 text-xs text-muted-foreground">
                {onReveal ? labels.partialWithReveal : labels.partial}
              </p>
            )}
          </div>
          <div
            className="m-2 mt-6 flex min-h-24 flex-wrap items-center justify-between gap-4 rounded-[28px] bg-background/60 px-6 py-5"
            aria-label={labels.selectionDetails}
          >
            {selection ? (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <File className="size-7 shrink-0 text-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold">
                      {selection.name}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {fileSize(selection.size, locale)} ·{" "}
                      {modified(selection.modifiedAt, locale)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selection.action === "open" && onOpen && (
                    <Button
                      className="h-12 min-w-[160px] rounded-2xl px-6 text-base has-[>svg]:px-6 lg:min-w-[180px]"
                      disabled={busy}
                      onClick={() => void action(true, selection.path)}
                    >
                      <ExternalLink className="size-4" />
                      {labels.openFile}
                    </Button>
                  )}
                  {onReveal && (
                    <Button
                      variant="secondary"
                      className="h-12 rounded-2xl px-6 text-base has-[>svg]:px-6"
                      disabled={busy}
                      onClick={() => void action(false, selection.path)}
                    >
                      <FolderOpen className="size-4" />
                      {labels.showInFolder}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">
                {labels.itemsSelectFile(directory.entries.length)}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
