"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Binary, ChevronLeft, Hash } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  contextualResourceIdentity,
  type StoryAuthoringResource,
  type StoryResourceCreationRequest,
  type StoryValueScope,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";

type QuestStoryValueType = "boolean" | "integer";

const TYPE_OPTIONS: Array<{
  type: QuestStoryValueType;
  icon: typeof Binary;
}> = [
  { type: "boolean", icon: Binary },
  { type: "integer", icon: Hash },
];

export function QuestStoryStateCreator({
  existing,
  request,
  title,
  description,
  onDraftChange,
}: Readonly<{
  existing: StoryAuthoringResource[];
  request: StoryResourceCreationRequest;
  title: string;
  description: string;
  onDraftChange: (resource: PendingStoryResource | null) => void;
}>) {
  const t = useTranslations("QuestStoryStateCreator");
  const options = TYPE_OPTIONS.filter((option) => request.allowedTypes.includes(option.type));
  const [type, setType] = useState<QuestStoryValueType | null>(() =>
    options.length === 1 ? (options[0]?.type ?? null) : null,
  );
  const [name, setName] = useState("");
  const [scope, setScope] = useState<StoryValueScope>(() => request.allowedScopes[0] ?? "player");

  const updateDraft = (nextType: QuestStoryValueType | null, nextName: string, nextScope: StoryValueScope) => {
    if (!nextType || !nextName.trim()) {
      onDraftChange(null);
      return;
    }
    const aliases = new Set(
      existing.map((resource) => resource.publicAlias).filter((alias): alias is string => !!alias),
    );
    const identity = contextualResourceIdentity(nextName, "variable", aliases);
    let key = identity.key;
    let suffix = 2;
    while (existing.some((resource) => resource.key === key)) key = `${identity.key}-${suffix++}`;
    onDraftChange({
      ...identity,
      key,
      label: nextName.trim(),
      kind: "variable",
      type: nextType,
      scope: nextScope,
      pending: true,
      body: simpleVariableBody(nextType, nextScope, identity.publicAlias),
    });
  };

  return (
    <div data-state-creator-view={type ?? "type"} className="space-y-5">
      {!type ? (
        <>
          <StateCreationIntro title={title} description={description} />
          <div>
            <p className="text-sm font-semibold">{t("whatToRemember")}</p>
            <p className="text-muted-foreground mt-1 text-sm leading-6">{t("chooseFormat")}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map(({ type: optionType, icon: Icon }) => (
              <button
                key={optionType}
                type="button"
                aria-label={t(`types.${optionType}.label`)}
                className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-28 items-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                onClick={() => {
                  setType(optionType);
                  updateDraft(optionType, name, scope);
                }}
              >
                <span className="bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-xs">
                  <Icon className="size-4" />
                </span>
                <span>
                  <strong className="block text-sm">{t(`types.${optionType}.label`)}</strong>
                  <span className="text-muted-foreground mt-1 block text-xs leading-5">
                    {t(`types.${optionType}.description`)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          {options.length > 1 ? (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
              onClick={() => {
                setType(null);
                updateDraft(null, name, scope);
              }}
            >
              <ChevronLeft className="size-4" /> {t("changeType")}
            </button>
          ) : null}
          <StateCreationIntro title={title} description={description} />
          <label className="block space-y-2">
            <span className="text-sm font-medium">{t("stateName")}</span>
            <Input
              aria-label={t("stateName")}
              placeholder={t(`placeholders.${type}`)}
              value={name}
              onInput={(event) => {
                const nextName = event.currentTarget.value;
                setName(nextName);
                updateDraft(type, nextName, scope);
              }}
            />
          </label>
          {request.allowedScopes.length > 1 ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("whoHasOwn")}</legend>
              <div className="bg-surface-raised grid grid-cols-2 rounded-full p-1">
                {request.allowedScopes.map((optionScope) => (
                  <button
                    key={optionScope}
                    type="button"
                    aria-pressed={scope === optionScope}
                    className={`min-h-10 rounded-full px-3 text-sm font-medium transition-colors ${scope === optionScope ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    onClick={() => {
                      setScope(optionScope);
                      updateDraft(type, name, optionScope);
                    }}
                  >
                    {optionScope === "player" ? t("perPlayer") : t("shared")}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="space-y-1">
            <p className="text-sm font-medium">{t(`initial.${type}`)}</p>
            <p className="text-muted-foreground mt-1 text-xs leading-5">{t("changeLater")}</p>
          </div>
        </>
      )}
    </div>
  );
}

function StateCreationIntro({ title, description }: Readonly<{ title: string; description: string }>) {
  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-muted-foreground text-sm leading-6">{description}</p>
    </div>
  );
}

function simpleVariableBody(
  type: QuestStoryValueType,
  scope: StoryValueScope,
  publicAlias: string,
): Record<string, unknown> {
  if (type === "boolean") return { type, scope, initialValue: false, publicAlias };
  return { type, scope, initialValue: 0, constraints: { min: 0, max: 1_000_000 }, publicAlias };
}
