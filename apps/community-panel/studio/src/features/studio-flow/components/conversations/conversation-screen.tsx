"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Download, Pencil, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  type ConversationDefinition,
  validateConversationDraft,
} from "@apeyron-engineering/shared-types";
import { useConversationAuthoring } from "@/features/studio-flow/session/use-conversation-authoring";
import {
  useServerActionBarPlacement,
  useServerSave,
} from "@/components/navigation/server-save-guard";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAuthoringServer, DEFAULT_NPC_HEAD } from "@/features/authoring-kernel/public";
import { cn } from "@/components/ui/utils";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import dynamic from "next/dynamic";
import { FlowEditorLoading } from "@/features/studio-flow/components/flow/flow-editor-loading";
import {
  buildConversationExport,
  conversationExportFilename,
  conversationImportIssueKey,
  importConversationExport,
  type ConversationImportIssue,
} from "./conversation-import-export";
import {
  forgetConversationDraft,
  readConversationDraft,
} from "./conversation-local-draft";
import {
  canonicalStudioFlowPagePath,
  canonicalStudioPath,
} from "@/lib/studio-route-contract";
import { useAuthoringNavigation } from "@/hooks/use-authoring-navigation";

const ConversationEditor = dynamic(
  () => import("./editor/conversation-editor").then((module) => module.ConversationEditor),
  { loading: FlowEditorLoading },
);

export function ConversationScreen({
  conversationId,
}: {
  conversationId: string;
}) {
  const t = useTranslations("ConversationScreen");
  const { serverId } = useAuthoringServer();
  const navigation = useAuthoringNavigation();
  const searchParams = useSearchParams();
  const worldKey = searchParams.get("worldKey")?.trim() || "world";
  const {
    conversation,
    npc: conversationNpc,
    destinations,
    storyResources,
    loading,
    notFound,
    onPage,
    loadError,
    dirty,
    saving,
    update,
    save,
    reload,
    recover,
  } = useConversationAuthoring(serverId, conversationId, worldKey);
  const [pendingImport, setPendingImport] =
    useState<ConversationDefinition | null>(null);
  const [importErrors, setImportErrors] = useState<ConversationImportIssue[]>(
    [],
  );
  const localDraftSeeded = useRef(false);

  const backHref = canonicalStudioPath(serverId, "npcs");
  const draftValid = !conversation || validateConversationDraft(conversation).ok;

  useEffect(() => {
    if (!notFound || conversation || localDraftSeeded.current) return;
    localDraftSeeded.current = true;
    const localDraft = readConversationDraft(serverId, conversationId);
    if (!localDraft) return;
    recover(localDraft);
  }, [conversation, conversationId, notFound, recover, serverId]);

  useServerActionBarPlacement("top");
  useServerSave({
    publicationScope: "studio:npcs",
    dirty,
    saving,
    canSave: draftValid,
    onSave: async () => {
      await save();
      forgetConversationDraft(serverId, conversationId);
    },
    onDiscard: () => forgetConversationDraft(serverId, conversationId),
    onConflictReload: reload,
  });

  const updateConversation = useCallback(
    (next: ConversationDefinition) => {
      update(next);
    },
    [update],
  );

  const renameConversation = useCallback(
    (title: string) => {
      if (!conversation) return;
      updateConversation({ ...conversation, title });
    },
    [conversation, updateConversation],
  );

  const exportConversation = useCallback(() => {
    if (!conversation) return;
    const exported = buildConversationExport(conversation);
    const blob = new Blob([JSON.stringify(exported, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = conversationExportFilename(conversation.title);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [conversation]);

  const importConversationFile = useCallback(
    async (file: File) => {
      if (!conversation) return;
      if (!file.name.toLowerCase().endsWith(".json")) {
        toast.error(t("fileMustBeJson"));
        return;
      }
      let text: string;
      try {
        text = await file.text();
      } catch {
        toast.error(t("cantRead"));
        return;
      }
      const result = importConversationExport(text, conversation.id, {
        worldPointKeys: new Set(
          destinations
            .filter((item) => item.kind === "world-point")
            .map((item) => item.key),
        ),
        spawnKeys: new Set(
          destinations
            .filter((item) => item.kind === "spawn")
            .map((item) => item.key),
        ),
      });
      if (!result.ok) {
        setImportErrors(result.errors);
        return;
      }
      setPendingImport(result.conversation);
    },
    [conversation, destinations, t],
  );

  const confirmImport = useCallback(() => {
    if (!pendingImport) return;
    updateConversation(pendingImport);
    setPendingImport(null);
    toast.success(t("imported"));
  }, [pendingImport, t, updateConversation]);

  const goBack = useCallback(
    () => navigation.back(backHref),
    [backHref, navigation],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ConversationHeader
        title={conversation?.title ?? t("untitled")}
        editable={!!conversation}
        onTitleChange={renameConversation}
        onBack={goBack}
        onExport={exportConversation}
        onImportFile={importConversationFile}
      />
      {loading ? (
        <p className="text-muted-foreground p-4 text-sm">{t("loading")}</p>
      ) : loadError ? (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-surface">
          <div className="bg-surface-raised max-w-md rounded-[28px] p-6 text-center">
            <h2 className="text-base font-semibold">{t("loadErrorTitle")}</h2>
            <p className="text-muted-foreground mt-2 text-sm">
              {t("loadErrorBody")}
            </p>
            <Button className="mt-5" onClick={() => void reload()}>{t("tryAgain")}</Button>
          </div>
        </div>
      ) : !conversation ? (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-surface">
          <div className="bg-surface-raised max-w-md rounded-[28px] p-6 text-center">
            {onPage ? (
              <>
                <h2 className="text-base font-semibold">{t("onPageTitle")}</h2>
                <p className="text-muted-foreground mt-2 text-sm">
                  {t("onPageBody")}
                </p>
                <Button asChild className="mt-5">
                  <a href={canonicalStudioFlowPagePath(serverId, onPage.pageId, onPage.nodeId)}>{t("openPage")}</a>
                </Button>
              </>
            ) : (
              <>
                <h2 className="text-base font-semibold">{t("notFoundTitle")}</h2>
                <p className="text-muted-foreground mt-2 text-sm">
                  {t("notFoundBody")}
                </p>
                <Button asChild className="mt-5">
                  <a href={backHref}>{t("backToStudio")}</a>
                </Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <SectionErrorBoundary key={conversation.id} name={conversation.title}>
          <ConversationEditor
            serverId={serverId}
            conversation={conversation}
            npcName={conversationNpc.name}
            npcHead={DEFAULT_NPC_HEAD}
            destinations={destinations}
            storyResources={storyResources}
            onChange={updateConversation}
            onImportFile={importConversationFile}
          />
        </SectionErrorBoundary>
      )}
      <ConfirmDialog
        open={pendingImport !== null}
        onOpenChange={(open) => {
          if (!open) setPendingImport(null);
        }}
        title={t("replaceTitle")}
        description={t("replaceDescription")}
        confirmLabel={t("replaceConfirm")}
        onConfirm={confirmImport}
      />
      <ConversationImportErrorDialog
        errors={importErrors}
        onClose={() => setImportErrors([])}
      />
    </div>
  );
}

function ConversationImportErrorDialog({
  errors,
  onClose,
}: {
  errors: ConversationImportIssue[];
  onClose: () => void;
}) {
  const t = useTranslations("ConversationScreen");
  const groups = useMemo(() => {
    const grouped = new Map<string, ConversationImportIssue[]>();
    for (const error of errors) {
      const kind = error.elementKind
        ? (t.has(`issueKinds.${error.elementKind}` as never) ? t(`issueKinds.${error.elementKind}` as never) : error.elementKind)
        : null;
      const label = error.elementId
        ? t(`${error.elementType === "node" ? "issueNode" : "issueLink"}${kind ? "Kind" : ""}` as "issueNode", { id: error.elementId, kind: kind ?? "" })
        : error.elementType === "wrapper"
          ? t("issueFile")
          : t("untitled");
      grouped.set(label, [...(grouped.get(label) ?? []), error]);
    }
    return [...grouped.entries()];
  }, [errors, t]);
  const issueMessage = (issue: ConversationImportIssue) => {
    const key = `issues.${conversationImportIssueKey(issue)}`;
    return t.has(key as never) ? (t as unknown as (key: string, values: Record<string, string>) => string)(key, issue.params ?? {}) : issue.message;
  };

  return (
    <Dialog
      open={errors.length > 0}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("importErrorTitle")}</DialogTitle>
          <DialogDescription>
            {t("importErrorBody", { count: errors.length })}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
          {groups.map(([label, issues]) => (
            <section
              key={label}
              className="rounded-md bg-surface-raised p-4"
            >
              <h3 className="text-sm font-semibold text-foreground">{label}</h3>
              <ul className="mt-2 space-y-2">
                {issues.map((issue, index) => (
                  <li
                    key={`${issue.code}:${issue.field}:${index}`}
                    className="text-sm text-muted-foreground"
                  >
                    <span className="font-medium text-foreground">
                      {issue.field}
                    </span>
                    {" — "}
                    {issueMessage(issue)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConversationHeader({
  title,
  editable,
  onTitleChange,
  onBack,
  onExport,
  onImportFile,
}: {
  title: string;
  editable: boolean;
  onTitleChange: (title: string) => void;
  onBack: () => void;
  onExport: () => void;
  onImportFile: (file: File) => Promise<void>;
}) {
  const t = useTranslations("ConversationScreen");
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <header className="bg-surface-raised flex h-12 shrink-0 items-center px-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={t("goBack")}
          onClick={onBack}
          className="rounded-full"
        >
          <ArrowLeft />
        </Button>
        <label
          className={cn(
            "group flex min-w-0 items-center gap-2 border-b border-border-strong pb-0.5 transition-colors",
            editable && "focus-within:border-primary",
          )}
        >
          <Input
            value={title}
            readOnly={!editable}
            onChange={(event) => onTitleChange(event.target.value)}
            aria-label={t("nameAria")}
            className="h-8 w-[min(24rem,calc(100vw-13rem))] rounded-none bg-transparent px-0 text-base font-semibold shadow-none ring-0 focus-visible:ring-0 md:text-base"
          />
          <Pencil
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-colors",
              editable && "group-focus-within:text-primary",
            )}
          />
        </label>
      </div>
      <div className="ml-3 flex shrink-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label={t("importAria")}
              disabled={!editable}
              onClick={() => inputRef.current?.click()}
              className="rounded-full"
            >
              <Upload />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("importTooltip")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label={t("exportAria")}
              disabled={!editable}
              onClick={onExport}
              className="rounded-full"
            >
              <Download />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("exportTooltip")}</TooltipContent>
        </Tooltip>
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json,.theatron-conversation.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = "";
            if (file) void onImportFile(file);
          }}
        />
      </div>
    </header>
  );
}
