import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSetServerItem } from "@/features/studio-items/api/set-server-item";
import { useServerItemRefs } from "@/api/item-references";
import { useAuthorization } from "@/components/auth/authorization";

export function ItemServerAssociation({
  serverId,
  itemId,
  archived,
}: {
  serverId: string;
  itemId: string;
  archived: boolean;
}) {
  const t = useTranslations("ItemServerAssociation");
  const refs = useServerItemRefs(serverId);
  const mutation = useSetServerItem();
  const { isWorkspaceAdmin: canChange } = useAuthorization();
  const [associationError, setAssociationError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const included = refs.data?.some((ref) => ref.definitionId === itemId) ?? false;

  async function toggleIncluded() {
    if (inFlight.current || refs.isPending || refs.isError) return;
    inFlight.current = true;
    setAssociationError(null);
    try {
      await mutation.mutateAsync({ serverId, itemId, included: !included });
      toast.success(included ? t("removed") : t("included"));
    } catch (cause) {
      setAssociationError(cause instanceof Error ? cause.message : t("updateFailed"));
    } finally {
      inFlight.current = false;
    }
  }

  if (refs.isPending) {
    return (
      <span role="status" className="text-xs text-muted-foreground">
        {t("checking")}
      </span>
    );
  }
  if (refs.isError) {
    return (
      <Button type="button" variant="secondary" onClick={() => void refs.refetch()}>
        {t("retry")}
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      {canChange && (!archived || included) && (
        <Button
          type="button"
          variant={included ? "destructive" : "secondary"}
          disabled={mutation.isPending}
          onClick={() => void toggleIncluded()}
        >
          {mutation.isPending ? (
            t("saving")
          ) : included ? (
            <>
              <Trash2 /> {t("remove")}
            </>
          ) : (
            <>
              <Plus /> {t("add")}
            </>
          )}
        </Button>
      )}
      {associationError && (
        <span role="alert" className="text-xs text-destructive-text">
          {associationError}
        </span>
      )}
    </div>
  );
}
