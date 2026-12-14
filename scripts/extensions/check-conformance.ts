import {
  regionSpatialProjection,
  regionSpatialDigest,
  type RegionSpatialSource,
} from "../../packages/shared-types/src/region-reference";
import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import {
  canonicalExtensionJson,
  extensionDigest,
  parseCanonicalExtensionJson,
  validateExtensionManifest,
  validateExtensionRelease,
  validateExtensionEntryConfiguration,
  EXTENSION_LIMITS,
} from "../../packages/shared-types/src/extensions";
import type { ExtensionManifest, ExtensionConfiguration } from "../../packages/shared-types/src/extensions";

const fixtures = new URL("../../specs/fixtures/extensions/", import.meta.url);
const json = async <T>(name: string): Promise<T> => JSON.parse(await readFile(new URL(name, fixtures), "utf8"));
const manifest = await json<ExtensionManifest>("manifest-v1.json");
const release = await json<unknown>("release-v1.json");
const baseline = validateExtensionManifest(manifest);
assert(baseline.valid, JSON.stringify(baseline));
assert(validateExtensionRelease(release, manifest).valid);

type Patch = { op: "replace" | "add" | "remove"; path: string; value?: unknown };
type Case = { name: string; target: "manifest" | "release"; patches: Patch[]; valid: boolean };
const cases = await json<Case[]>("manifest-cases-v1.json");
for (const test of cases) {
  const candidate = structuredClone(test.target === "manifest" ? manifest : release);
  for (const patch of test.patches) {
    const keys = patch.path.slice(1).split("/");
    let parent = candidate as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) parent = parent[key] as Record<string, unknown>;
    const key = keys.at(-1)!;
    if (patch.op === "remove") delete parent[key];
    else parent[key] = patch.value;
  }
  const result =
    test.target === "manifest" ? validateExtensionManifest(candidate) : validateExtensionRelease(candidate, manifest);
  assert.equal(result.valid, test.valid, `${test.name}: ${JSON.stringify(result)}`);
}
const configurations = await json<{ entry: string; value: unknown; valid: boolean }[]>("configuration-cases-v1.json");
for (const test of configurations) {
  const result = validateExtensionEntryConfiguration(
    manifest.entries.find((e) => e.id === test.entry)!,
    test.value,
  );
  assert.equal(result.length === 0, test.valid, JSON.stringify(test));
}
const vectors = await json<{ value: unknown; canonical: string; sha256: string }[]>("canonical-v1.json");
for (const vector of vectors) {
  assert.equal(canonicalExtensionJson(vector.value), vector.canonical);
  assert.equal(extensionDigest(vector.value), vector.sha256);
  assert.deepEqual(parseCanonicalExtensionJson(vector.canonical), vector.value);
}
const schemaKinds = structuredClone(manifest.entries[2]);
schemaKinds.configuration = await json<ExtensionConfiguration>("configuration-schema-v1.json");
schemaKinds.presentation.controls = [];
schemaKinds.constraints = [
  {
    schema: "settings",
    left: "enabled",
    operator: "requires",
    right: "details",
    message: "Details required when enabled",
  },
];
const allKindsManifest = structuredClone(manifest);
allKindsManifest.entries = [schemaKinds];
assert(validateExtensionManifest(allKindsManifest).valid);
const kindCases = await json<{ name: string; value: unknown; valid: boolean }[]>("schema-kind-cases-v1.json");
for (const test of kindCases)
  assert.equal(validateExtensionEntryConfiguration(schemaKinds, test.value).length === 0, test.valid, test.name);

// Region-owned semantic freezing agrees with independent portable vectors.
const regions = await json<{ source: RegionSpatialSource; canonical: string; sha256: string }[]>(
  "region-reference-identities-v1.json",
);
for (const vector of regions) {
  assert.equal(canonicalExtensionJson(regionSpatialProjection(vector.source)), vector.canonical);
  assert.equal(regionSpatialDigest(vector.source), vector.sha256);
}

// In-memory-only hazards and transport boundaries complement portable JSON fixtures.
const cycle: Record<string, unknown> = {};
cycle.self = cycle;
for (const invalid of [
  cycle,
  new Date(),
  { number: NaN },
  { number: Infinity },
  { number: 1.25 },
  { number: 9007199254740992 },
  { missing: undefined },
  { text: "\ud800" },
  new Array(2),
  { text: "a".repeat(EXTENSION_LIMITS.bytes) },
]) {
  assert.throws(() => canonicalExtensionJson(invalid));
}
assert.throws(() => parseCanonicalExtensionJson('{"a":1,"a":2}'));
assert.throws(() => parseCanonicalExtensionJson('{"a":1.0}'));
assert.throws(() => parseCanonicalExtensionJson('{ "a":1}'));
let deep: unknown = null;
for (let i = 0; i < 34; i++) deep = [deep];
assert.throws(() => canonicalExtensionJson(deep));
assert.throws(() => canonicalExtensionJson(Array.from({ length: EXTENSION_LIMITS.values + 1 }, () => 0)));
let getterCalled = false;
assert.throws(() =>
  canonicalExtensionJson({
    get dangerous() {
      getterCalled = true;
      return 1;
    },
  }),
);
assert.equal(getterCalled, false);
const configurationCount = configurations.length + kindCases.length;
console.log(
  `Extension v1 conformance passed: ${cases.length} manifest/release cases, ${configurationCount} configurations, ` +
    `${vectors.length} independent digest vectors, JSON/transport limits.`,
);
