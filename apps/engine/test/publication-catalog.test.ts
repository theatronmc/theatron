import { expect, test } from "bun:test";
import { DataSource } from "typeorm";
import { UnprocessableEntityException } from "@nestjs/common";
import type { PublicationState, PublishCaptureCandidate } from "@apeyron-engineering/shared-types";
import { catalogChanged } from "../src/AUTHORING_MODULE/domain/catalog-locks.ts";
import { LocalCatalogAccess } from "../src/COMMUNITY_POLICY_MODULE/local-catalog-access.ts";
import { TenantContextService } from "../src/TENANCY_MODULE/context/tenant-context.service.ts";
import { CatalogUnlockService } from "../src/AUTHORING_MODULE/services/catalog-unlock.service.ts";
import { publicationCatalog } from "../src/AUTHORING_MODULE/services/runtime-compilation/catalog-unlocks.ts";

function capture(): PublishCaptureCandidate {
  const item = { kind: "item" as const, label: "Lantern", schemaVersion: 2, body: {} };
  return {
    sourceHash: "fixture",
    composition: {
      items: [
        { ...item, key: "local" },
        { ...item, key: "lantern", platformItemVersionId: "first" },
      ],
      components: [],
      placements: [],
      scenarioVersions: [],
    },
    npcPrograms: { programs: [], owners: [] },
    disabledExecutionUnits: [],
    diagnostics: [],
    publishable: true,
  };
}

test("a successor checks the accepted version even when the draft has moved on", async () => {
  const ctx = new TenantContextService();
  const draft = capture();
  const state: PublicationState = { version: 1, slices: {}, catalog: publicationCatalog(draft) };
  expect(state.catalog?.items).toEqual([{ key: "lantern", versionId: "first" }]);
  const access = new CatalogUnlockService(
    {
      previewUnavailableSkins: false,
      locksFor: () => new LocalCatalogAccess().locksFor(),
      async publicationDiagnostics(tenantId, catalog) {
        expect(tenantId).toBe("workspace");
        return catalog?.items.some((item) => item.versionId === "first")
          ? [{ code: "item.unavailable", path: "items.lantern", message: "Replace the lantern" }]
          : [];
      },
    },
    ctx,
  );
  await ctx.runAs("workspace", undefined, async () => {
    expect(await access.draftDiagnostics(draft, [])).toHaveLength(1);
    draft.composition.items![1]!.platformItemVersionId = "second";
    expect(await access.draftDiagnostics(draft, [])).toEqual([]);
    expect(await access.baselineDiagnostics(state)).toMatchObject([{ path: "items.lantern" }]);
    const db = new DataSource({ type: "postgres" });
    await expect(access.assertBaseline(state, db.manager)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});

test("a local catalog needs no extra policy or publication history", async () => {
  const ctx = new TenantContextService();
  const access = new CatalogUnlockService(new LocalCatalogAccess(), ctx);
  await ctx.runAs("workspace", undefined, async () => {
    expect(await access.draftDiagnostics(capture(), [])).toEqual([]);
    expect(await access.baselineDiagnostics({ version: 1, slices: {} })).toEqual([]);
  });
});

test("the accepted catalog records each preset and gesture once", () => {
  const draft = capture();
  const skin = { type: "preset", presetKey: "village:merchant" };
  draft.composition.components.push({
    kind: "npc",
    key: "merchant",
    label: "Merchant",
    schemaVersion: 1,
    body: { skinSource: skin, alternate: skin },
  });
  draft.flowBook = {
    schemaVersion: 2,
    executable: true,
    chapters: [],
    variables: [],
    pages: [
      {
        id: "intro",
        label: "Intro",
        chapterId: null,
        edges: [],
        nodes: ["start", "end"].map((id) => ({
          id,
          nodeType: "action.npc-gesture",
          config: { clipId: "wave" },
        })),
      },
    ],
  };
  expect(publicationCatalog(draft)).toEqual({
    items: [{ key: "lantern", versionId: "first" }],
    skinKeys: ["village:merchant"],
    clipIds: ["wave"],
  });
});

test("pin-only updates and previously untracked catalogs need a fresh acceptance", () => {
  const draft = capture();
  const first = publicationCatalog(draft);
  expect(catalogChanged(undefined, undefined)).toBe(false);
  expect(catalogChanged(undefined, first)).toBe(true);
  expect(catalogChanged(first, publicationCatalog(draft))).toBe(false);
  draft.composition.items![1]!.platformItemVersionId = "second";
  expect(catalogChanged(first, publicationCatalog(draft))).toBe(true);
});

test("a bundled clip stays in the accepted catalog even without a gesture node", async () => {
  const ctx = new TenantContextService();
  const access = new CatalogUnlockService(
    {
      previewUnavailableSkins: false,
      locksFor: () => new LocalCatalogAccess().locksFor(),
      async publicationDiagnostics(_, catalog) {
        return catalog?.clipIds.includes("wave")
          ? [{ code: "gesture.unavailable", path: "clips.wave", message: "Refresh the pack" }]
          : [];
      },
    },
    ctx,
  );
  const state: PublicationState = { version: 1, slices: {}, catalog: access.references(capture(), ["wave"]) };
  await ctx.runAs("workspace", undefined, async () => {
    expect(await access.draftDiagnostics(capture(), [])).toEqual([]);
    expect(await access.baselineDiagnostics(state)).toMatchObject([{ path: "clips.wave" }]);
  });
});
