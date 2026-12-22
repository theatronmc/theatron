import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type {
  FlowBookWorkspaceProps,
  FlowBookState,
} from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import type { useFlowBookNavigation } from "@/features/studio-flow/components/flow/book/use-flow-book-navigation";
import type { useFlowBookOrganization } from "@/features/studio-flow/components/flow/book/use-flow-book-organization";

export function FlowBookDialogs({
  session,
  onSelectPage,
  onDiscardCurrentPage,
  state,
  reloadLatest,
  discardLocalOpen,
  setDiscardLocalOpen,
  chapterDelete,
  setChapterDelete,
  navigation,
  organization,
}: Pick<FlowBookWorkspaceProps, "session" | "onSelectPage" | "onDiscardCurrentPage"> & {
  state: FlowBookState;
  reloadLatest: () => void | Promise<void>;
  discardLocalOpen: boolean;
  setDiscardLocalOpen: (open: boolean) => void;
  chapterDelete: string | null;
  setChapterDelete: (chapterId: string | null) => void;
  navigation: ReturnType<typeof useFlowBookNavigation>;
  organization: ReturnType<typeof useFlowBookOrganization>;
}) {
  const t = useTranslations("FlowBook");
  const { pendingPageId, setPendingPageId, pendingNodeId, navigate } = navigation;
  const { pageDelete, setPageDelete, runOrganizationMutation } = organization;

  return (
    <>
      <ConfirmDialog
        open={discardLocalOpen}
        onOpenChange={setDiscardLocalOpen}
        title={t("discardLocal.title")}
        description={t("discardLocal.description")}
        confirmLabel={t("discardLocal.confirm")}
        onConfirm={async () => {
          await reloadLatest();
          onDiscardCurrentPage?.();
        }}
      />
      <ConfirmDialog
        open={pendingPageId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingPageId(null);
        }}
        title={t("discard.title")}
        description={t("discard.description")}
        confirmLabel={t("discard.confirm")}
        showCancel={false}
        alternateAction={
          state.dirtyUnit === "page"
            ? {
                label: t("discard.keepDraft"),
                onClick: async () => {
                  if (!pendingPageId) return;
                  if (onSelectPage) await navigate(pendingPageId, pendingNodeId);
                  else await session.openPage(pendingPageId);
                },
              }
            : undefined
        }
        onConfirm={async () => {
          const pageId = pendingPageId;
          setPendingPageId(null);
          if (pageId) {
            session.discardChanges();
            onDiscardCurrentPage?.();
            await navigate(pageId, pendingNodeId);
          }
        }}
      />
      <ConfirmDialog
        open={chapterDelete !== null}
        onOpenChange={(open) => {
          if (!open) setChapterDelete(null);
        }}
        title={t("deleteChapter.title")}
        description={
          chapterDelete
            ? t("deleteChapter.description", {
                name: state.book?.chapters.find((entry) => entry.id === chapterDelete)?.label ?? "",
                count: state.book?.pages.filter((entry) => entry.chapterId === chapterDelete).length ?? 0,
              })
            : undefined
        }
        confirmLabel={t("deleteChapter.confirm")}
        onConfirm={async () => {
          if (chapterDelete)
            await runOrganizationMutation(() => {
              session.confirmDeleteChapter(chapterDelete);
            });
        }}
      />
      <ConfirmDialog
        open={pageDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPageDelete(null);
        }}
        title={t("deletePage.title")}
        description={pageDelete ? t("deletePage.description", { count: pageDelete.nodeCount }) : undefined}
        confirmLabel={t("deletePage.confirm")}
        onConfirm={() => {
          if (pageDelete)
            void runOrganizationMutation(() => {
              session.confirmDeletePage(pageDelete.pageId);
            });
        }}
      />
    </>
  );
}
