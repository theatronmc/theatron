import { FlowBookSidebar } from "@/features/studio-flow/components/flow/book/flow-book-sidebar";
import { cn } from "@/components/ui/utils";
import { Button } from "@/components/ui/button";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";
import { FlowVariablesCatalog } from "@/features/studio-flow/components/flow/variables/flow-variables-catalog";
import { FlowVariablesDialogs } from "@/features/studio-flow/components/flow/variables/flow-variables-dialogs";
import { FlowVariablesHeader } from "@/features/studio-flow/components/flow/variables/flow-variables-header";
import { FlowVariablesInspectorPanel } from "@/features/studio-flow/components/flow/variables/flow-variables-inspector-panel";

export function FlowVariablesView({
  props,
  state,
}: Readonly<{ props: FlowVariablesWorkspaceProps; state: FlowVariablesState }>) {
  const { serverId, book, onOpenPage } = props;
  const { t, error, conflict, reloadSelectedVariable } = state;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-surface">
      <FlowBookSidebar
        book={book?.body ?? null}
        serverId={serverId}
        selectedPageId={null}
        dirtyPageIds={[]}
        editingDisabled
        onSelect={(pageId) => onOpenPage?.(pageId)}
        activeDestination="variables"
        className="my-3 ml-2"
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <FlowVariablesHeader props={props} state={state} />
        <div
          className={cn(
            "absolute inset-x-4 top-16 z-30 max-w-2xl",
            error ? "pointer-events-auto" : "pointer-events-none",
          )}
        >
          {error ? (
            <p role="alert" className="text-destructive-text text-sm font-medium drop-shadow-sm">
              {error}
            </p>
          ) : null}
          {conflict ? (
            <Button variant="ghost" size="sm" onClick={reloadSelectedVariable}>
              {t("reloadData")}
            </Button>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-1">
          <FlowVariablesCatalog props={props} state={state} />
          <FlowVariablesInspectorPanel props={props} state={state} />
        </div>
      </div>
      <FlowVariablesDialogs props={props} state={state} />
    </div>
  );
}
