"use client";

import Link from "@/components/navigation/guarded-link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { NpcPageSummary } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";
import { useAuthoringServer, populationPageLabel, type PopulationRegion } from "@/features/authoring-kernel/public";
import { canonicalStudioFlowPagePath, npcSheetPath } from "@/lib/studio-route-contract";
import { useCreatePopulationPage } from "./population-page-hooks";

export function InhabitantsFolder({
  moduleId,
  region,
  population,
}: Readonly<{
  moduleId: string;
  region?: PopulationRegion;
  population: { compositionId?: string; page?: NpcPageSummary; loaded: boolean };
}>) {
  const t = useTranslations("MapInhabitants");
  const { serverId } = useAuthoringServer();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { dirty, requestTransition } = useServerNavigationGuard();
  const { create, pending } = useCreatePopulationPage();
  const worldKey = searchParams.get("world") ?? "world";
  const rosterHref = npcSheetPath(serverId, worldKey, `${moduleId}#0`);

  if (population.page)
    return (
      <Button asChild className="mb-5 w-full justify-between">
        <Link href={canonicalStudioFlowPagePath(serverId, population.page.pageId)}>
          <span>{t("openPage")}</span>
          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
        </Link>
      </Button>
    );

  const createPage = async () => {
    if (!region || !population.compositionId) return;
    try {
      const pageId = await create({
        compositionId: population.compositionId,
        label: populationPageLabel(region, moduleId),
        region: region.key,
        module: moduleId,
      });
      requestTransition(() => router.push(canonicalStudioFlowPagePath(serverId, pageId)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("createFailed"));
    }
  };

  return (
    <div className="mb-5 space-y-2">
      {region && population.loaded ? (
        <Button
          className="w-full justify-between"
          disabled={dirty || pending || !population.compositionId}
          title={dirty ? t("saveFirst") : undefined}
          onClick={() => void createPage()}
        >
          <span>{t("createPage")}</span>
        </Button>
      ) : null}
      <Button asChild variant="secondary" className="w-full justify-between">
        <Link href={rosterHref}>
          <span>{t("customize")}</span>
          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
        </Link>
      </Button>
    </div>
  );
}
