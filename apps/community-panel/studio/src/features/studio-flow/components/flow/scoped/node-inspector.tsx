import { FlowConditionFields } from "@/features/studio-flow/components/flow/flow-condition-fields";
import { useTranslations } from "next-intl";
import { flowAllowsExternalValues, type FlowVocabulary } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { InspectorSelect } from "@/features/studio-flow/components/flow/inspector-select";
import type {
  StoryAuthoringResource,
  StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import { StoryVariableMutationEditor } from "@/features/studio-flow/components/story/story-variable-mutation-editor";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import type {
  FlowNodeData,
  FlowDestinationOption,
} from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import { PlaceholderTextField } from "@/features/studio-flow/components/flow/scoped/fields/placeholder-text-field";
import { PlayerActionConfigFields } from "@/features/studio-flow/components/flow/scoped/fields/player-action-config-fields";

export function NodeInspector({
  serverId,
  data,
  vocabulary,
  destinations,
  storyResources,
  onRequestStoryResource,
  onChange,
}: Readonly<{
  serverId: string;
  data: FlowNodeData;
  vocabulary: FlowVocabulary;
  destinations: FlowDestinationOption[];
  storyResources: StoryAuthoringResource[];
  onRequestStoryResource?: (request: StoryResourceCreationRequest) => void;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const t = useTranslations("FlowScoped");
  if (data.nodeType === "event.region-inside") {
    const seconds = typeof data.config.cooldownSeconds === "number" ? data.config.cooldownSeconds : 30;
    return (
      <label className="block space-y-2">
        <span className="text-xs font-medium text-muted-foreground">{t("fields.interval")}</span>
        <Input
          type="number"
          min={1}
          max={3600}
          value={seconds}
          onChange={(event) =>
            onChange({
              ...data.config,
              cooldownSeconds: Math.max(1, Math.min(3600, Number(event.target.value) || 1)),
            })
          }
        />
      </label>
    );
  }
  if (data.start) {
    return <p className="text-muted-foreground text-sm">{t("fields.startNode")}</p>;
  }
  if (data.nodeType === "action.message") {
    return (
      <PlaceholderTextField
        kind="textarea"
        label={t("fields.message")}
        vocabulary={vocabulary}
        value={String(data.config.message ?? "")}
        onValueChange={(message) => onChange({ ...data.config, message })}
      />
    );
  }
  if (data.nodeType === "action.command") {
    return (
      <div className="space-y-4">
        <PlaceholderTextField
          kind="input"
          label={t("fields.command")}
          vocabulary={vocabulary}
          value={String(data.config.command ?? "")}
          onValueChange={(command) => onChange({ ...data.config, command })}
        />
        <InspectorSelect
          label={t("fields.runAs")}
          value={String(data.config.executeAs ?? "server")}
          options={[
            { value: "server", label: t("fields.runAsServer") },
            { value: "player", label: t("fields.runAsPlayer") },
          ]}
          onChange={(executeAs) => onChange({ ...data.config, executeAs })}
        />
      </div>
    );
  }
  if (data.nodeType === "condition.gate")
    return <p className="text-sm text-muted-foreground">{t("fields.gateHint")}</p>;
  if (data.nodeType === "condition.comparison") {
    return (
      <FlowConditionFields
        value={data.config.condition as StoryCondition | undefined}
        resources={storyResources}
        allowExternal={flowAllowsExternalValues(vocabulary)}
        onCreateResource={onRequestStoryResource}
        onChange={(condition) => onChange(condition ? { condition } : {})}
      />
    );
  }

  if (data.nodeType === "action.variable-set") {
    return (
      <StoryVariableMutationEditor
        config={data.config}
        resources={storyResources}
        onCreateResource={onRequestStoryResource}
        onChange={onChange}
      />
    );
  }
  if (data.nodeType.startsWith("action.player-")) {
    return (
      <PlayerActionConfigFields
        serverId={serverId}
        actionType={data.nodeType}
        config={data.config}
        destinations={destinations}
        onChange={onChange}
      />
    );
  }
  return <p className="text-muted-foreground text-sm">{t("fields.noSettings")}</p>;
}
