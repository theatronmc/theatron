"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import {
  DEFAULT_SERVER_GAME_RULES,
  DEFAULT_SERVER_OPERATIONAL_SETTINGS,
  DIFFICULTIES,
  PUBLICATION_SCOPE,
  SERVER_GAME_MODES,
  isServerResourcePackArchive,
  type ServerResourcePackArchive,
} from "@apeyron-engineering/shared-types";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Form } from "@/components/ui/form";
import { useServerSave } from "@/components/navigation/server-save-guard";
import { usePublicationReview } from "@/api/publication";
import {
  useServerComposition,
  useCompositionAuthoringSnapshot,
  useEnsureServerComposition,
  useSaveCompositionUnit,
  usePublishServerRuntime,
} from "@/features/authoring-kernel/public";
import { useServer, useUpdateServer } from "@/api/servers";
import { toast } from "sonner";
import {
  countDirtyFields,
  curatedFallbackValues,
  normalizeCuratedGameRules,
  preserveHiddenOperationalSettings,
  resolveCuratedRules,
} from "./curated-server-settings";
import { BedrockSupportSection } from "./bedrock-support-section";
import { ResourcePackArchiveCard } from "./resource-pack-archive-card";
import {
  fallbackCatalog,
} from "./server-rule-catalog";
import {
  CollapsibleSettingsSection,
  CuratedRuleTile,
  GameRulesSkeleton,
  HeroStat,
  RuleNumberTile,
  RuleSelect,
  RuleToggleTile,
  ServerSettingsSection,
  type ServerSettingsFormValues,
} from "./server-settings-fields";

export function GameRulesScreen({ serverId }: { serverId: string }) {
  const t = useTranslations("GameRules");
  const { data: server, refetch: refetchServer } = useServer(serverId);
  const update = useUpdateServer({ meta: { silentError: true } });
  const composition = useServerComposition(serverId);
  const ensureComposition = useEnsureServerComposition();
  const compositionSnapshot = useCompositionAuthoringSnapshot(composition.data?.id);
  const saveUnit = useSaveCompositionUnit();
  const review = usePublicationReview(serverId, { enabled: false });
  const publish = usePublishServerRuntime({ meta: { silentError: true } });
  const [publishingResourcePack, setPublishingResourcePack] = useState(false);
  // Read the same composition component that the pack upload writes.
  const resourcePackComponent = compositionSnapshot.data?.components.find(
    (component) =>
      component.kind === "resource-pack" &&
      component.key === "server:resource-pack" &&
      component.deletedAt === null,
  );
  const resourcePackArchive: ServerResourcePackArchive | null =
    isServerResourcePackArchive(resourcePackComponent?.body.archive)
      ? resourcePackComponent.body.archive
      : null;
  const gameRuleDefinitions = useMemo(
    () => fallbackCatalog(server?.minecraftVersion),
    [server?.minecraftVersion],
  );
  const curatedRules = useMemo(
    () => resolveCuratedRules(gameRuleDefinitions),
    [gameRuleDefinitions],
  );
  const baseRules = curatedRules.filter((rule) => rule.group === "base");
  const advancedRules = curatedRules.filter(
    (rule) => rule.group === "advanced",
  );
  const fallbackValues = useMemo(
    () => curatedFallbackValues(curatedRules),
    [curatedRules],
  );
  const savedRuleValues = useMemo(
    () =>
      normalizeCuratedGameRules(
        {
          ...fallbackValues,
          ...DEFAULT_SERVER_GAME_RULES,
          ...(server?.gameRules ?? {}),
        },
        curatedRules,
      ),
    [fallbackValues, curatedRules, server?.gameRules],
  );

  const form = useForm<ServerSettingsFormValues>({
    defaultValues: {
      difficulty: "normal",
      defaultGameMode: "survival",
      gameRules: normalizeCuratedGameRules(
        DEFAULT_SERVER_GAME_RULES,
        curatedRules,
      ),
      operationalSettings: DEFAULT_SERVER_OPERATIONAL_SETTINGS,
      bedrockSupport: false,
    },
  });

  useEffect(() => {
    if (server && composition.isError && !ensureComposition.isPending) {
      void ensureComposition.mutateAsync(serverId).catch(() => undefined);
    }
  }, [composition.isError, ensureComposition.isPending, ensureComposition.mutateAsync, server, serverId]);

  useEffect(() => {
    if (server) {
      form.reset({
        difficulty: server.difficulty ?? "normal",
        defaultGameMode: server.defaultGameMode ?? "survival",
        gameRules: savedRuleValues,
        operationalSettings:
          server.operationalSettings ?? DEFAULT_SERVER_OPERATIONAL_SETTINGS,
        bedrockSupport: server.bedrockSupport ?? false,
      });
    }
  }, [server, form, savedRuleValues]);

  async function onSubmit(data: ServerSettingsFormValues) {
    await update.mutateAsync({
      id: serverId,
      input: {
        expectedUpdatedAt: server?.updatedAt,
        difficulty: data.difficulty,
        defaultGameMode: data.defaultGameMode,
        gameRules: normalizeCuratedGameRules(data.gameRules, curatedRules),
        operationalSettings: preserveHiddenOperationalSettings(
          data.operationalSettings,
          server?.operationalSettings,
        ),
        bedrockSupport: data.bedrockSupport,
      },
    });
    form.reset(data);
  }

  /** Publish the base pack independently of unrelated draft settings. */
  async function saveAndPublishResourcePack(
    archive: ServerResourcePackArchive | null,
  ) {
    if (!server) return;
    if (!composition.data || !compositionSnapshot.data) {
      toast.error(t("waitForSettings"));
      return;
    }
    setPublishingResourcePack(true);
    try {
      const current = resourcePackComponent;
      await saveUnit.mutateAsync({
        compositionId: composition.data.id,
        input: {
          unit: { type: "resource-pack", resourceKey: "server:resource-pack" },
          createComponents: current
            ? []
            : [{
                kind: "resource-pack",
                key: "server:resource-pack",
                label: "Resource pack",
                body: { archive },
              }],
          updateComponents: current
            ? [{
                id: current.id,
                input: {
                  expectedLockVersion: current.lockVersion,
                  body: { archive },
                },
              }]
            : [],
          deleteComponents: [],
          createPlacements: [],
          updatePlacements: [],
          deletePlacements: [],
        },
      });
      const refreshed = await review.refetch();
      const token = refreshed.data?.review;
      const scoped = refreshed.data?.scopes?.[PUBLICATION_SCOPE.RESOURCE_PACK];
      if (!token || !scoped?.publishable || !scoped.sourceHash) {
        throw new Error(scoped?.diagnostics?.[0]?.message ?? t("cannotPublish"));
      }
      await publish.mutateAsync({
        serverId,
        scope: PUBLICATION_SCOPE.RESOURCE_PACK,
        idempotencyKey: crypto.randomUUID(),
        review: { ...token, scope: PUBLICATION_SCOPE.RESOURCE_PACK, scopeSourceHash: scoped.sourceHash },
      });
      toast.success(t("packPublished"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("packPublishFailed"));
    } finally {
      setPublishingResourcePack(false);
    }
  }

  useServerSave({
    publicationScope: "settings",
    dirty: form.formState.isDirty,
    changeCount: countDirtyFields(form.formState.dirtyFields),
    saving: update.isPending,
    onSave: () => form.handleSubmit(onSubmit)(),
    onRevert: () => form.reset(),
    onConflictReload: async () => {
      await refetchServer();
    },
  });

  // Keep the reveal mounted across loading and loaded states.
  if (!server) {
    return (
      <SkeletonReveal loading skeleton={<GameRulesSkeleton />} className="min-h-0 flex-1">
        {null}
      </SkeletonReveal>
    );
  }

  const activeRules = curatedRules.filter(
    (rule) => rule.type === "boolean" && savedRuleValues[rule.key] === true,
  ).length;

  return (
    <SkeletonReveal loading={false} skeleton={<GameRulesSkeleton />} className="min-h-0 flex-1">
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <section className="relative -mx-4 -mt-8 flex min-h-[360px] shrink-0 items-end overflow-hidden rounded-none p-6 sm:-mx-8 sm:-mt-10 sm:p-8 md:mx-0 md:mt-0 md:rounded-[28px]">
        <div className="absolute inset-0 [mask-image:linear-gradient(to_bottom,black_50%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,black_50%,transparent_100%)] md:[mask-image:none] md:[-webkit-mask-image:none]">
          <Image
            src="/posters/app/mc-hero.png"
            fill
            sizes="100vw"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="from-background via-background/70 to-background/20 absolute inset-0 bg-gradient-to-t" />
        </div>
        <div className="relative z-10 flex w-full flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
            <HeroStat
              label={t("difficultyLabel")}
              value={t(`difficulty.${server.difficulty ?? "normal"}`)}
            />
            <HeroStat
              label={t("gameModeLabel")}
              value={t(`gameMode.${server.defaultGameMode ?? "survival"}`)}
            />
            <HeroStat
              label={t("activeRules")}
              number={{ value: activeRules, format: (n) => `${n} / ${curatedRules.length}` }}
            />
          </div>
        </div>
      </section>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex min-h-0 flex-1 flex-col gap-4"
        >
          <div className="glass shrink-0 rounded-[28px] p-6">
            <div className="grid gap-6 sm:grid-cols-2">
              <RuleSelect
                control={form.control}
                name="difficulty"
                label={t("difficultyLabel")}
                options={DIFFICULTIES.map((value) => ({ value, label: t(`difficulty.${value}`) }))}
              />
              <RuleSelect
                control={form.control}
                name="defaultGameMode"
                label={t("gameModeLabel")}
                options={SERVER_GAME_MODES.map((value) => ({ value, label: t(`gameMode.${value}`) }))}
              />
            </div>
          </div>

          <ResourcePackArchiveCard
            serverId={serverId}
            value={resourcePackArchive}
            onChange={(value) =>
              void saveAndPublishResourcePack(value)
            }
            publishing={publishingResourcePack}
          />

          <BedrockSupportSection
            control={form.control}
            serverId={serverId}
            savedEnabled={server.bedrockSupport ?? false}
          />

          <ServerSettingsSection
            title={t("access.title")}
            description={t("access.description")}
          >
            <RuleToggleTile
              control={form.control}
              name="operationalSettings.whitelistEnabled"
              label={t("access.whitelist")}
            />
            <RuleToggleTile
              control={form.control}
              name="operationalSettings.enforceWhitelist"
              label={t("access.enforceWhitelist")}
            />
            <RuleNumberTile
              control={form.control}
              name="operationalSettings.maxPlayers"
              label={t("access.maxPlayers")}
              min={1}
              max={100000}
            />
          </ServerSettingsSection>

          <ServerSettingsSection
            title={t("rulesSection.title")}
            description={t("rulesSection.description")}
          >
            {baseRules.map((rule) => (
              <CuratedRuleTile
                key={rule.id}
                control={form.control}
                rule={rule}
              />
            ))}
          </ServerSettingsSection>

          <CollapsibleSettingsSection
            title={t("advanced.title")}
            description={t("advanced.description")}
          >
            {advancedRules.map((rule) => (
              <CuratedRuleTile
                key={rule.id}
                control={form.control}
                rule={rule}
              />
            ))}
          </CollapsibleSettingsSection>

          <CollapsibleSettingsSection
            title={t("performance.title")}
            description={t("performance.description")}
          >
            <RuleNumberTile
              control={form.control}
              name="operationalSettings.viewDistance"
              label={t("performance.viewDistance")}
              min={3}
              max={32}
            />
            <RuleNumberTile
              control={form.control}
              name="operationalSettings.simulationDistance"
              label={t("performance.simulationDistance")}
              min={3}
              max={32}
            />
          </CollapsibleSettingsSection>
        </form>
      </Form>
    </div>
    </SkeletonReveal>
  );
}
