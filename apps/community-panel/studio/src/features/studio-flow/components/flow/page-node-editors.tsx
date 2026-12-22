"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import type { ConversationDefinition, FlowPageBody, FlowPageNode } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { useConversationAuthoringContext } from "@/features/studio-flow/api/conversation-authoring";
import { npcPointSettings, useNpcHead } from "@/features/authoring-kernel/public";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import dynamic from "next/dynamic";
import { FlowEditorLoading } from "@/features/studio-flow/components/flow/flow-editor-loading";
import {
  conversationImportIssueKey,
  importConversationExport,
} from "@/features/studio-flow/components/conversations/conversation-import-export";
import { CrowdForm } from "./crowd-form";

const ConversationEditor = dynamic(
  () =>
    import("@/features/studio-flow/components/conversations/editor/conversation-editor").then(
      (module) => module.EmbeddedConversationEditor,
    ),
  { loading: FlowEditorLoading },
);

export function hasPageNodeEditor(node: FlowPageNode): boolean {
  return node.nodeType === "dialogue" || node.nodeType === "crowd";
}

export function PageNodeEditor({
  serverId,
  compositionId,
  page,
  node,
  storyResources,
  onChange,
  onClose,
}: Readonly<{
  serverId?: string;
  compositionId?: string;
  page: FlowPageBody;
  node: FlowPageNode;
  storyResources: StoryAuthoringResource[];
  onChange: (page: FlowPageBody) => boolean;
  onClose: () => void;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const configure = (config: Record<string, unknown>) =>
    onChange({ ...page, nodes: page.nodes.map((entry) => (entry.id === node.id ? { ...entry, config } : entry)) });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="bg-surface-raised flex h-12 shrink-0 items-center gap-3 px-3">
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={t("backToFlow")}
          className="rounded-full"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <p className="truncate text-sm font-semibold">{String(node.config.label ?? "")}</p>
      </div>
      {node.nodeType === "dialogue" ? (
        <DialogueEditor
          serverId={serverId}
          compositionId={compositionId}
          page={page}
          node={node}
          storyResources={storyResources}
          configure={configure}
        />
      ) : (
        <section aria-label={t("population")} className="space-y-5 overflow-y-auto p-5">
          <CrowdForm
            config={node.config}
            population={populationOf(page, node)}
            onChange={(patch) => {
              const config: Record<string, unknown> = { ...node.config, ...patch };
              for (const [field, value] of Object.entries(patch)) if (value === undefined) delete config[field];
              configure(config);
            }}
          />
        </section>
      )}
    </div>
  );
}

function DialogueEditor({
  serverId,
  compositionId,
  page,
  node,
  storyResources,
  configure,
}: Readonly<{
  serverId?: string;
  compositionId?: string;
  page: FlowPageBody;
  node: FlowPageNode;
  storyResources: StoryAuthoringResource[];
  configure: (config: Record<string, unknown>) => boolean;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const tConversation = useTranslations("ConversationScreen");
  const conversation = node.config.conversation as ConversationDefinition;
  const characters = page.nodes.filter((entry) => entry.nodeType === "npc");
  const speaker = characters.length === 1 ? characters[0] : undefined;
  const definition = (speaker?.config.definition ?? null) as Record<string, unknown> | null;
  const world = String(page.nodes.find((entry) => entry.nodeType === "placement")?.config.world ?? "world");
  const context = useConversationAuthoringContext(compositionId, world);
  const destinations = useMemo(
    () => (context.data?.destinations ?? []).map((destination) => ({ ...destination })),
    [context.data],
  );
  const head = useNpcHead(serverId ?? "", speaker ? npcPointSettings(definition, null) : null);
  const update = (next: ConversationDefinition) => configure({ ...node.config, label: next.title, conversation: next });
  const importFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".json")) {
      toast.error(t("fileMustBeJson"));
      return;
    }
    const result = importConversationExport(await file.text(), conversation.id, {
      worldPointKeys: new Set(destinations.filter((entry) => entry.kind === "world-point").map((entry) => entry.key)),
      spawnKeys: new Set(destinations.filter((entry) => entry.kind === "spawn").map((entry) => entry.key)),
    });
    if (!result.ok) {
      const [issue] = result.errors;
      const key = issue ? `issues.${conversationImportIssueKey(issue)}` : null;
      toast.error(
        issue && key && tConversation.has(key as never)
          ? (tConversation as unknown as (key: string, values: Record<string, string>) => string)(
              key,
              issue.params ?? {},
            )
          : result.error,
      );
      return;
    }
    if (update(result.conversation)) toast.success(t("dialogueImported"));
  };
  return (
    <SectionErrorBoundary key={node.id} name={conversation.title}>
      <ConversationEditor
        key={node.id}
        serverId={serverId ?? ""}
        conversation={conversation}
        npcName={String((definition as { name?: unknown } | null)?.name ?? speaker?.config.label ?? "NPC")}
        npcHead={head}
        destinations={destinations}
        storyResources={storyResources}
        onChange={(next) => update(next)}
        onImportFile={importFile}
      />
    </SectionErrorBoundary>
  );
}

function populationOf(page: FlowPageBody, crowd: FlowPageNode) {
  const linked = new Set(
    page.edges.flatMap((edge) => {
      if (edge.source === crowd.id) return [edge.target];
      return edge.target === crowd.id ? [edge.source] : [];
    }),
  );
  const binding = page.nodes.find((entry) => entry.nodeType === "population" && linked.has(entry.id));
  return binding ? { region: String(binding.config.region), module: String(binding.config.module) } : null;
}
