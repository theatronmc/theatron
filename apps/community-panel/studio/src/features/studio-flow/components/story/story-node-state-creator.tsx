"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Binary, ChevronLeft, Hash, ListTree, Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  contextualResourceIdentity,
  defaultStoryVariableBody,
  type StoryAuthoringResource,
  type StoryResourceCreationRequest,
  type StoryValueScope,
  type StoryValueType,
} from "./story-authoring-model";
import type { PendingStoryResource } from "./story-context-resource-creator";

const TYPE_OPTIONS: Array<{
  type: StoryValueType;
  icon: typeof Binary;
}> = [
  { type: "boolean", icon: Binary },
  { type: "integer", icon: Hash },
  { type: "decimal", icon: Percent },
  { type: "enum", icon: ListTree },
];

export function StoryNodeStateCreator({
  existing,
  request,
  onCreate,
}: {
  existing: StoryAuthoringResource[];
  request: StoryResourceCreationRequest;
  onCreate: (resource: PendingStoryResource) => void;
}) {
  const t = useTranslations("StoryNodeStateCreator");
  const options = TYPE_OPTIONS.filter(
    (option) =>
      (option.type === "boolean" || option.type === "integer") &&
      request.allowedTypes.includes(option.type),
  );
  const [type, setType] = useState<StoryValueType | null>(() =>
    options.length === 1 ? options[0]!.type : null,
  );
  const [name, setName] = useState("");
  const [scope, setScope] = useState<StoryValueScope>(
    () => request.allowedScopes[0] ?? "player",
  );

  const create = () => {
    if (!type || !name.trim()) return;
    onCreate(buildPendingStoryResource(name, type, scope, existing));
  };

  return (
    <div className="space-y-5" data-state-creator-view={type ?? "type"}>
      {!type ? (
        <>
          <div>
            <h3 className="text-sm font-semibold">{t("whatToRemember")}</h3>
            <p className="text-muted-foreground mt-1 text-xs leading-5">
              {t("chooseFormat")}
            </p>
          </div>
          <div className="space-y-2">
            {options.map(
              ({ type: optionType, icon: Icon }) => (
                <button
                  key={optionType}
                  type="button"
                  className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-20 w-full items-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                  onClick={() => setType(optionType)}
                >
                  <span className="bg-primary/10 text-primary grid size-10 shrink-0 place-items-center rounded-xs">
                    <Icon className="size-4" />
                  </span>
                  <span>
                    <strong className="block text-sm">{t(`types.${optionType}.label`)}</strong>
                    <span className="text-muted-foreground mt-1 block text-xs leading-5">
                      {t(`types.${optionType}.description`)}
                    </span>
                  </span>
                </button>
              ),
            )}
          </div>
        </>
      ) : (
        <>
          {options.length > 1 ? (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
              onClick={() => setType(null)}
            >
              <ChevronLeft className="size-4" /> {t("changeType")}
            </button>
          ) : null}
          <div>
            <h3 className="text-sm font-semibold">{t("nameTheState")}</h3>
            <p className="text-muted-foreground mt-1 text-xs leading-5">
              {t("nameHint")}
            </p>
          </div>
          <label className="block space-y-2">
            <span className="text-sm font-medium">{t("stateName")}</span>
            <Input
              aria-label={t("stateName")}
              autoFocus
              placeholder={t(`placeholders.${type}`)}
              value={name}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </label>
          {request.allowedScopes.length > 1 ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                {t("whoHasOwn")}
              </legend>
              <div className="bg-surface-raised grid grid-cols-2 rounded-full p-1">
                {request.allowedScopes.map((optionScope) => (
                  <button
                    key={optionScope}
                    type="button"
                    aria-pressed={scope === optionScope}
                    className={`min-h-10 rounded-full px-3 text-xs font-medium transition-colors ${scope === optionScope ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    onClick={() => setScope(optionScope)}
                  >
                    {optionScope === "player" ? t("perPlayer") : t("shared")}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="border-primary/20 bg-primary/[0.06] rounded-2xl border p-3">
            <p className="text-sm font-medium">
              {t(type === "boolean" ? "initial.boolean" : type === "enum" ? "initial.enum" : "initial.number")}
            </p>
            <p className="text-muted-foreground mt-1 text-xs leading-5">
              {t("changeLater")}
            </p>
          </div>
          <Button
            type="button"
            className="w-full"
            disabled={!name.trim()}
            onClick={create}
          >
            {t("create")}
          </Button>
        </>
      )}
    </div>
  );
}

export function buildPendingStoryResource(
  name: string,
  type: StoryValueType,
  scope: StoryValueScope,
  existing: StoryAuthoringResource[],
): PendingStoryResource {
  const aliases = new Set(
    existing
      .map((resource) => resource.publicAlias)
      .filter((alias): alias is string => !!alias),
  );
  const identity = contextualResourceIdentity(name, "variable", aliases);
  let key = identity.key;
  let suffix = 2;
  while (existing.some((resource) => resource.key === key))
    key = `${identity.key}-${suffix++}`;
  return {
    ...identity,
    key,
    label: name.trim(),
    kind: "variable",
    type,
    scope,
    pending: true,
    body: defaultStoryVariableBody(type, scope, identity.publicAlias),
  };
}
