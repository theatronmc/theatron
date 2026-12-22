import { Plus, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InlineServerSaveButton } from "@/components/layouts/server-action-bar";
import { FlowSelect } from "@/features/studio-flow/components/flow/flow-select";
import type { FlowVariablesWorkspaceProps } from "@/features/studio-flow/components/flow/variables/flow-variables-workspace";
import type { FlowVariablesState } from "@/features/studio-flow/components/flow/variables/use-flow-variables-state";

export function FlowVariablesHeader({
  props,
  state,
}: Readonly<{
  props: FlowVariablesWorkspaceProps;
  state: FlowVariablesState;
}>) {
  const { search, onSearch, typeFilter = "", onTypeFilterChange, stateReset } = props;
  const { t, busy, dirty, setCreating, setEditing, setError, setResetError, setResetTarget, setResetOpen } = state;
  return (
    <header className="bg-surface-raised flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4 sm:px-5">
      <div className="min-w-0">
        <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">Flow</p>
        <h1 className="truncate text-base font-semibold">{t("title")}</h1>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <label className="relative hidden min-w-0 sm:block sm:w-44 md:w-48 lg:w-64">
          <span className="sr-only">{t("search.label")}</span>
          <Input
            aria-label={t("search.label")}
            placeholder={t("search.placeholder")}
            value={search}
            disabled={busy || dirty}
            onInput={(event) => onSearch(event.currentTarget.value)}
            className="h-9 bg-surface pl-9 text-sm"
          />
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
        </label>
        <FlowSelect
          ariaLabel={t("typeFilter.label")}
          value={typeFilter}
          placeholder={t("typeFilter.all")}
          className="h-9 w-44 bg-surface md:w-48 lg:w-64"
          options={[
            { value: "boolean", label: t("typeFilter.boolean") },
            { value: "integer", label: t("typeFilter.integer") },
          ]}
          onValueChange={(value) => onTypeFilterChange?.(value)}
        />
        <Button
          size="sm"
          onClick={() => {
            setCreating(true);
            setEditing(null);
            setError(null);
          }}
          disabled={busy || dirty}
        >
          <Plus /> <span className="hidden sm:inline">{t("newVariable")}</span>
        </Button>
        {stateReset ? (
          <Button
            size="sm"
            variant="glass"
            title={stateReset.unavailableReason ?? undefined}
            disabled={busy || !!stateReset.unavailableReason}
            onClick={() => {
              setResetError(null);
              setResetTarget(null);
              setResetOpen(true);
            }}
          >
            <RotateCcw /> <span className="hidden sm:inline">{t("resetStateAll")}</span>
          </Button>
        ) : null}
        <InlineServerSaveButton />
      </div>
    </header>
  );
}
