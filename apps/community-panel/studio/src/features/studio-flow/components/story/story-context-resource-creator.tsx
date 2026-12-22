"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Database, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PlaceholderSuggestionInput } from "./placeholder-suggestion-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  contextualResourceIdentity,
  type StoryAuthoringResource,
  type StoryValueScope,
  type StoryValueType,
  type StoryResourceCreationRequest,
} from "./story-authoring-model";

export type PendingStoryResource = StoryAuthoringResource & {
  body: Record<string, unknown>;
};

/** @public */
export function StoryContextResourceCreator({
  existing,
  onCreate,
  allowExternal = true,
  forceOpen = false,
  request = null,
}: Readonly<{
  existing: StoryAuthoringResource[];
  onCreate: (resource: PendingStoryResource) => void;
  allowExternal?: boolean;
  forceOpen?: boolean;
  request?: StoryResourceCreationRequest | null;
}>) {
  const t = useTranslations("StoryContextResourceCreator");
  const [name, setName] = useState("");
  const [type, setType] = useState<StoryValueType>("boolean");
  const [scope, setScope] = useState<StoryValueScope>("player");
  const [external, setExternal] = useState(false);
  const [token, setToken] = useState("");
  const [templatePending, setTemplatePending] = useState(false);
  const permittedTypes = request?.allowedTypes ?? (["boolean", "integer", "decimal", "enum"] as const);
  const permittedScopes = request?.allowedScopes ?? (["player", "server"] as const);
  const externalPermitted = allowExternal && (request?.allowExternal ?? true);
  const effectiveType = permittedTypes.includes(type) ? type : (permittedTypes[0] ?? type);
  const effectiveScope = permittedScopes.includes(scope) ? scope : (permittedScopes[0] ?? scope);
  useEffect(() => {
    if (!externalPermitted) setExternal(false);
    setType(effectiveType);
    setScope(effectiveScope);
  }, [effectiveScope, effectiveType, externalPermitted, request]);
  const create = () => {
    const identity = contextualResourceIdentity(
      name,
      external ? "external" : "variable",
      new Set(existing.map((resource) => resource.publicAlias).filter((alias): alias is string => !!alias)),
    );
    let key = identity.key;
    let suffix = 2;
    while (existing.some((resource) => resource.key === key)) key = `${identity.key}-${suffix++}`;
    const body = external
      ? { type: effectiveType, scope: effectiveScope, papiToken: token, publicAlias: identity.publicAlias }
      : variableBody(effectiveType, effectiveScope, identity.publicAlias);
    onCreate({
      ...identity,
      key,
      label: name.trim(),
      kind: external ? "external" : "variable",
      type: effectiveType,
      scope: effectiveScope,
      body,
    });
    setName("");
    setToken("");
    setTemplatePending(false);
  };
  return (
    <details className="bg-surface-raised/55 group rounded-md p-4" open={forceOpen || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span className="bg-primary/10 text-primary grid size-9 place-items-center rounded-xs">
          <Database className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block">{t("title")}</span>
          <span className="text-muted-foreground mt-0.5 block text-xs font-normal">{t("subtitle")}</span>
        </span>
        <Plus className="text-muted-foreground size-4 transition-transform group-open:rotate-45" />
      </summary>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Input
          aria-label={t("nameAria")}
          placeholder={t("namePlaceholder")}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {externalPermitted ? (
          <Select
            value={external ? "external" : "variable"}
            onValueChange={(value) => {
              const nextExternal = value === "external";
              setExternal(nextExternal);
              if (nextExternal && type === "enum") setType("boolean");
            }}
          >
            <SelectTrigger className="w-full" aria-label={t("categoryAria")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="variable">{t("storyState")}</SelectItem>
              <SelectItem value="external">{t("pluginValue")}</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
        <Select value={effectiveType} onValueChange={(value) => setType(value as StoryValueType)}>
          <SelectTrigger className="w-full" aria-label={t("typeAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {permittedTypes.includes("boolean") ? <SelectItem value="boolean">{t("boolean")}</SelectItem> : null}
            {permittedTypes.includes("integer") ? <SelectItem value="integer">{t("integer")}</SelectItem> : null}
            {permittedTypes.includes("decimal") ? <SelectItem value="decimal">{t("decimal")}</SelectItem> : null}
            {!external && permittedTypes.includes("enum") ? <SelectItem value="enum">{t("enum")}</SelectItem> : null}
          </SelectContent>
        </Select>
        <Select value={effectiveScope} onValueChange={(value) => setScope(value as StoryValueScope)}>
          <SelectTrigger className="w-full" aria-label={t("scopeAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {permittedScopes.includes("player") ? <SelectItem value="player">{t("perPlayer")}</SelectItem> : null}
            {permittedScopes.includes("server") ? <SelectItem value="server">{t("server")}</SelectItem> : null}
          </SelectContent>
        </Select>
        {external ? (
          <div className="space-y-2">
            <span className="text-sm font-medium">{t("pluginCode")}</span>
            <PlaceholderSuggestionInput
              ariaLabel={t("pluginCode")}
              placeholder="%vault_eco_balance%"
              value={token}
              onChange={setToken}
              onTemplatePendingChange={setTemplatePending}
            />
          </div>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          disabled={!name.trim() || (external && (!/^%[^%\r\n]{1,126}%$/.test(token) || templatePending))}
          onClick={create}
        >
          {t("create")}
        </Button>
      </div>
    </details>
  );
}

export function pendingStoryResourceInput(resource: PendingStoryResource) {
  return {
    kind: resource.kind === "variable" ? ("variable" as const) : ("external-value" as const),
    key: resource.key,
    label: resource.label,
    body: resource.body,
    authoringMetadata: { contextCreated: true },
    schemaVersion: 1,
  };
}

function variableBody(type: StoryValueType, scope: StoryValueScope, publicAlias: string): Record<string, unknown> {
  if (type === "boolean") return { type, scope, initialValue: false, publicAlias };
  if (type === "integer")
    return {
      type,
      scope,
      initialValue: 0,
      constraints: { min: 0, max: 1_000_000 },
      publicAlias,
    };
  if (type === "decimal")
    return {
      type,
      scope,
      initialValue: "0",
      constraints: { min: "-1000000", max: "1000000", scale: 2 },
      publicAlias,
    };
  return {
    type,
    scope,
    initialValue: "value",
    constraints: { values: ["value"] },
    publicAlias,
  };
}
