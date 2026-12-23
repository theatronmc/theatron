import type { ReactNode } from "react";
import { Map as MapIcon, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspaceHeader } from "@/components/ui/workspace-surface";

export function NpcWorkspace({
  title,
  status,
  actions,
  children,
}: Readonly<{ title: string; status?: ReactNode; actions?: ReactNode; children: ReactNode }>) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col [--workspace-header-height:4rem]">
      <WorkspaceHeader stackBelow="md" className="absolute inset-x-0 top-0 z-30" actions={actions}>
        <div className="flex min-w-0 items-center gap-2">
          <Users className="text-primary size-4 shrink-0" aria-hidden />
          <h1 className="min-w-0 truncate text-base font-semibold">{title}</h1>
          {status}
        </div>
      </WorkspaceHeader>
      {children}
    </div>
  );
}

export function NpcEmptyState({ mapHref }: Readonly<{ mapHref: string }>) {
  const t = useTranslations("NpcRoster");
  return (
    <EmptyState
      className="mt-(--workspace-header-height)"
      icon={Users}
      title={t("emptyTitle")}
      description={t("emptyDescription")}
      action={
        <Button asChild>
          <Link href={mapHref}>
            <MapIcon />
            {t("goToMap")}
          </Link>
        </Button>
      }
    />
  );
}
