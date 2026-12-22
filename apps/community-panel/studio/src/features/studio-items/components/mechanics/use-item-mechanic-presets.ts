"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  validateItemMechanicPresets,
  validateItemBaseAttack,
  type ItemBaseAttack,
  type ItemMechanicPreset,
  type ItemMechanicPresetCatalog as Catalog,
  type ItemMechanicPresetIssue as Diagnostic,
} from "@apeyron-engineering/shared-types";
import { getItemMechanics, preflightItemMechanics } from "@/features/studio-items/api/item-mechanics";
import { ApiError, useApi } from "@/lib/api-client";

class MechanicsCatalogChangedError extends Error {}

export function useItemMechanicPresets(
  serverId: string,
  itemId: string | undefined,
  initial: ItemMechanicPreset[],
  initialAttack?: { value?: ItemBaseAttack; conflict: boolean; hasOtherAttributes: boolean },
  /** A locked copy skips the mechanics catalog and preflight. */
  options: { locked?: boolean } = {},
) {
  const locked = options.locked === true;
  const t = useTranslations("ItemMechanicPresets");
  const api = useApi();
  const [presets, setPresets] = useState(initial);
  const [baseAttack, setBaseAttack] = useState<ItemBaseAttack | null>(initialAttack?.value ?? null);
  const baseAttackDirty = JSON.stringify(baseAttack) !== JSON.stringify(initialAttack?.value ?? null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [verified, setVerified] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const signature = JSON.stringify({ presets, ...(baseAttackDirty ? { baseAttack } : {}) });
  const localDiagnostics = [
    ...validateItemMechanicPresets(presets),
    ...(baseAttack ? validateItemBaseAttack(baseAttack) : []),
  ];
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getItemMechanics(api, serverId);
      setCatalog(next);
      setError(null);
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("catalogUnavailable"));
      return null;
    } finally {
      setLoading(false);
    }
  }, [api, serverId, t]);

  useEffect(() => {
    if (locked) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [locked, refresh]);

  /** Drops the result of any check still in flight. */
  const invalidateChecks = useCallback(() => {
    sequence.current++;
  }, []);

  const markConflict = useCallback(
    async (cause: unknown) => {
      if (!(cause instanceof MechanicsCatalogChangedError) && !(cause instanceof ApiError && cause.status === 409))
        return;
      invalidateChecks();
      setVerified(null);
      setStale(true);
      await refresh();
    },
    [invalidateChecks, refresh],
  );

  const preflight = useCallback(async () => {
    if (locked) return {};
    if (!catalog) throw new Error(t("waitCatalog"));
    const issues = [...validateItemMechanicPresets(presets), ...(baseAttack ? validateItemBaseAttack(baseAttack) : [])];
    if (issues.length) throw new Error(issues.map(({ message }) => message).join(" · "));
    const result = await preflightItemMechanics(api, serverId, {
      presets,
      ...(baseAttackDirty ? { baseAttack } : {}),
      expectedExtensionLockDigest: catalog.lockDigest,
      ...(itemId ? { itemId } : {}),
    });
    if (result.lockDigest !== catalog.lockDigest) throw new MechanicsCatalogChangedError(t("catalogChanged"));
    if (!result.valid) {
      setVerified(null);
      setDiagnostics(
        result.diagnostics.map((issue) => ({
          ...issue,
          path: issue.path.replace(/^mechanicPresets/, "presets"),
        })),
      );
      throw new Error(result.diagnostics.map(({ message }) => message).join(" · "));
    }
    return {
      mechanicPresets: presets,
      ...(baseAttackDirty ? { baseAttack } : {}),
      expectedExtensionLockDigest: catalog.lockDigest,
    };
  }, [api, baseAttack, baseAttackDirty, catalog, itemId, locked, presets, serverId, t]);

  useEffect(() => {
    const current = ++sequence.current;
    setVerified(null);
    setDiagnostics([]);
    if (locked || !catalog || stale || localDiagnostics.length) return;
    const timer = setTimeout(() => {
      void preflightItemMechanics(api, serverId, {
        ...JSON.parse(signature),
        expectedExtensionLockDigest: catalog.lockDigest,
        ...(itemId ? { itemId } : {}),
      })
        .then((result) => {
          if (current !== sequence.current) return;
          setDiagnostics(
            result.diagnostics.map((issue) => ({
              ...issue,
              path: issue.path.replace(/^mechanicPresets/, "presets"),
            })),
          );
          setError(null);
          if (result.valid && result.lockDigest === catalog.lockDigest) setVerified(signature);
        })
        .catch((cause: unknown) => {
          if (current !== sequence.current) return;
          setError(cause instanceof Error ? cause.message : t("checkFailed"));
          void markConflict(cause);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      invalidateChecks();
    };
  }, [
    api,
    catalog,
    invalidateChecks,
    itemId,
    localDiagnostics.length,
    locked,
    markConflict,
    serverId,
    signature,
    stale,
    t,
  ]);

  return {
    presets,
    setPresets,
    baseAttack,
    setBaseAttack,
    baseAttackConflict: initialAttack?.conflict ?? false,
    hasOtherAttributes: initialAttack?.hasOtherAttributes ?? false,
    catalog,
    loading,
    stale,
    error,
    diagnostics: [...localDiagnostics, ...diagnostics],
    ready: locked || (!!catalog && !stale && !localDiagnostics.length && verified === signature),
    dirty: baseAttackDirty || JSON.stringify(presets) !== JSON.stringify(initial),
    preflight,
    markConflict,
    revalidate: async () => {
      setVerified(null);
      await refresh();
      setStale(false);
    },
  };
}
