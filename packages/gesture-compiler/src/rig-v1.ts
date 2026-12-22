import { createHash } from "node:crypto";
import {
  preflightGestureBundle,
  type GestureBundleDiagnostic,
  type GestureBundlePreflightResult,
} from "./preflight.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

type Vec3 = [number, number, number];

export interface RigV1Bone {
  index: number;
  id: string;
  parentIndex: number;
  subtreeEndIndex: number;
  bind: {
    translation: Vec3;
    rotation: [number, number, number, number];
    scale: Vec3;
  };
  bounds: { min: Vec3; max: Vec3 };
  geometrySlot: string;
  materialSlot: string;
}

export interface RigV1 {
  schemaVersion: 1;
  compilerVersion: "gesture-compiler-v1";
  sourceSha256: string;
  profile: "theatron-humanoid-v1";
  coordinateSystem: {
    handedness: "right";
    up: "+y";
    forward: "+z";
  };
  bones: RigV1Bone[];
  materialSlots: ["skin"];
}

export interface RigV1Artifact {
  bytes: Uint8Array;
  sha256: string;
}

export interface RigV1CompilationResult {
  ok: boolean;
  rig: RigV1 | null;
  artifact: RigV1Artifact | null;
  diagnostics: GestureBundleDiagnostic[];
  preflight: GestureBundlePreflightResult;
}

interface BoneContract {
  id: string;
  parent: string | null;
  pivot: Vec3;
  subtreeEndIndex: number;
}

const BONES: readonly BoneContract[] = [
  { id: "root", parent: null, pivot: [0, 0, 0], subtreeEndIndex: 11 },
  { id: "torso", parent: "root", pivot: [0, 16, 0], subtreeEndIndex: 7 },
  { id: "head", parent: "torso", pivot: [0, 28, 0], subtreeEndIndex: 3 },
  {
    id: "left_upper_arm",
    parent: "torso",
    pivot: [6, 24, 0],
    subtreeEndIndex: 5,
  },
  {
    id: "left_lower_arm",
    parent: "left_upper_arm",
    pivot: [6, 16, 0],
    subtreeEndIndex: 5,
  },
  {
    id: "right_upper_arm",
    parent: "torso",
    pivot: [-6, 24, 0],
    subtreeEndIndex: 7,
  },
  {
    id: "right_lower_arm",
    parent: "right_upper_arm",
    pivot: [-6, 16, 0],
    subtreeEndIndex: 7,
  },
  {
    id: "left_upper_leg",
    parent: "root",
    pivot: [2, 12, 0],
    subtreeEndIndex: 9,
  },
  {
    id: "left_lower_leg",
    parent: "left_upper_leg",
    pivot: [2, 4, 0],
    subtreeEndIndex: 9,
  },
  {
    id: "right_upper_leg",
    parent: "root",
    pivot: [-2, 12, 0],
    subtreeEndIndex: 11,
  },
  {
    id: "right_lower_leg",
    parent: "right_upper_leg",
    pivot: [-2, 4, 0],
    subtreeEndIndex: 11,
  },
] as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function compileRigV1Bundle(archive: Uint8Array): RigV1CompilationResult {
  const preflight = preflightGestureBundle(archive);
  if (!preflight.ok || preflight.acceptedSource === null) {
    return {
      ok: false,
      rig: null,
      artifact: null,
      diagnostics: preflight.diagnostics,
      preflight,
    };
  }
  const compiled = compileModel(preflight.acceptedSource.model, preflight.acceptedSource.modelPath);
  const diagnostics = [...preflight.diagnostics, ...compiled.diagnostics].sort(compareDiagnostics);
  if (diagnostics.some((item) => item.severity === "error") || compiled.rig === null) {
    return { ok: false, rig: null, artifact: null, diagnostics, preflight };
  }
  return {
    ok: true,
    rig: compiled.rig,
    artifact: encodeRigV1(compiled.rig),
    diagnostics,
    preflight,
  };
}

interface OutlinerGroup {
  value: Record<string, unknown>;
  parent: string | null;
}

interface OutlinerScan {
  sourcePath: string;
  diagnostics: GestureBundleDiagnostic[];
  groups: Map<string, OutlinerGroup>;
  referencedCubeIds: Set<string>;
}

function visitOutlinerGroup(
  scan: OutlinerScan,
  candidate: unknown,
  parent: string | null,
  ancestors: readonly string[],
): void {
  const { sourcePath, diagnostics, groups } = scan;
  if (!isRecord(candidate)) return;
  const owned = isRecord(candidate.theatron) ? candidate.theatron : null;
  const id = owned && typeof owned.boneId === "string" ? owned.boneId : null;
  if (owned === null || id === null) {
    diagnostics.push(
      diagnostic(
        "bone_id_missing",
        "Group requires theatron.boneId",
        `${sourcePath}#/outliner`,
        undefined,
        "theatron-humanoid-v1.bone-id",
      ),
    );
    return;
  }
  if (ancestors.includes(id))
    diagnostics.push(
      diagnostic(
        "hierarchy_cycle",
        `Bone ${id} occurs beneath itself`,
        `${sourcePath}#/outliner`,
        id,
        "theatron-humanoid-v1.acyclic-hierarchy",
      ),
    );
  for (const key of Object.keys(owned))
    if (key !== "boneId")
      diagnostics.push(
        diagnostic(
          "unknown_theatron_field",
          `Unknown required bone field ${key}`,
          `${sourcePath}#/outliner`,
          id,
          "rig-v1.owned-fields",
        ),
      );
  if (groups.has(id))
    diagnostics.push(
      diagnostic(
        "bone_id_duplicate",
        `Duplicate bone id ${id}`,
        `${sourcePath}#/outliner`,
        id,
        "theatron-humanoid-v1.unique-bone-id",
      ),
    );
  else groups.set(id, { value: candidate, parent });
  for (const child of Array.isArray(candidate.children) ? candidate.children : [])
    visitOutlinerChild(scan, child, id, ancestors);
}

function visitOutlinerChild(scan: OutlinerScan, child: unknown, id: string, ancestors: readonly string[]): void {
  if (typeof child !== "string") {
    visitOutlinerGroup(scan, child, id, [...ancestors, id]);
    return;
  }
  const { sourcePath, diagnostics, referencedCubeIds } = scan;
  if (referencedCubeIds.has(child))
    diagnostics.push(
      diagnostic(
        "cube_reference_duplicate",
        `Cube ${child} is assigned to more than one bone`,
        `${sourcePath}#/outliner`,
        id,
        "rig-v1.single-bone-geometry",
      ),
    );
  referencedCubeIds.add(child);
}

function scanOutliner(model: Record<string, unknown>, sourcePath: string, diagnostics: GestureBundleDiagnostic[]) {
  const scan: OutlinerScan = { sourcePath, diagnostics, groups: new Map(), referencedCubeIds: new Set() };
  const outliner = Array.isArray(model.outliner) ? model.outliner : [];
  for (const root of outliner) visitOutlinerGroup(scan, root, null, []);
  if (scan.groups.size > 32)
    diagnostics.push(
      diagnostic(
        "bone_limit",
        "Rig exceeds the 32 bone limit",
        `${sourcePath}#/outliner`,
        undefined,
        "rig-v1.max-bones",
      ),
    );
  return scan;
}

function collectCubes(
  model: Record<string, unknown>,
  referencedCubeIds: ReadonlySet<string>,
  sourcePath: string,
  diagnostics: GestureBundleDiagnostic[],
): Map<string, Record<string, unknown>> {
  const elements = Array.isArray(model.elements) ? model.elements.filter(isRecord) : [];
  if (elements.length > 64)
    diagnostics.push(
      diagnostic(
        "cube_limit",
        "Rig exceeds the 64 cube limit",
        `${sourcePath}#/elements`,
        undefined,
        "rig-v1.max-cubes",
      ),
    );
  const cubes = new Map<string, Record<string, unknown>>();
  for (const element of elements) {
    if (typeof element.uuid !== "string") {
      diagnostics.push(
        diagnostic(
          "cube_id_missing",
          "Every cube requires a UUID",
          `${sourcePath}#/elements`,
          undefined,
          "rig-v1.unique-cube-id",
        ),
      );
    } else if (cubes.has(element.uuid)) {
      diagnostics.push(
        diagnostic(
          "cube_id_duplicate",
          `Duplicate cube UUID ${element.uuid}`,
          `${sourcePath}#/elements`,
          undefined,
          "rig-v1.unique-cube-id",
        ),
      );
    } else {
      cubes.set(element.uuid, element);
    }
  }
  for (const cubeId of referencedCubeIds)
    if (!cubes.has(cubeId))
      diagnostics.push(
        diagnostic(
          "cube_reference_missing",
          `Outliner references missing cube ${cubeId}`,
          `${sourcePath}#/outliner`,
          undefined,
          "rig-v1.geometry-closure",
        ),
      );
  for (const cubeId of cubes.keys())
    if (!referencedCubeIds.has(cubeId))
      diagnostics.push(
        diagnostic(
          "cube_unassigned",
          `Cube ${cubeId} is not assigned to a bone`,
          `${sourcePath}#/elements`,
          undefined,
          "rig-v1.geometry-closure",
        ),
      );
  return cubes;
}

function bindPoseChecks(
  contract: (typeof BONES)[number],
  group: OutlinerGroup,
  sourcePath: string,
  diagnostics: GestureBundleDiagnostic[],
): void {
  if (group.parent !== contract.parent)
    diagnostics.push(
      diagnostic(
        "hierarchy_unsupported",
        `Bone ${contract.id} must be parented to ${contract.parent ?? "the root"}`,
        `${sourcePath}#/outliner`,
        contract.id,
        "theatron-humanoid-v1.hierarchy",
      ),
    );
  const pivot = vec3(group.value.origin);
  if (pivot === null || !sameVec(pivot, contract.pivot))
    diagnostics.push(
      diagnostic(
        "pivot_modified",
        `Bone ${contract.id} must retain pivot [${contract.pivot.join(", ")}]`,
        `${sourcePath}#/outliner`,
        contract.id,
        "theatron-humanoid-v1.pivot",
      ),
    );
  const rotation = vec3(group.value.rotation);
  if (rotation === null || !sameVec(rotation, [0, 0, 0]))
    diagnostics.push(
      diagnostic(
        "bind_rotation_unsupported",
        `Bone ${contract.id} bind rotation must be zero`,
        `${sourcePath}#/outliner`,
        contract.id,
        "rig-v1.bind-transform",
      ),
    );
}

function boneIndex(indexById: ReadonlyMap<string, number>, id: string): number {
  const index = indexById.get(id);
  if (index === undefined) throw new Error(`Unknown RigV1 bone ${id}`);
  return index;
}

function compileBone(
  contract: (typeof BONES)[number],
  index: number,
  group: OutlinerGroup,
  cubes: ReadonlyMap<string, Record<string, unknown>>,
  indexById: ReadonlyMap<string, number>,
  sourcePath: string,
  diagnostics: GestureBundleDiagnostic[],
): RigV1Bone {
  bindPoseChecks(contract, group, sourcePath, diagnostics);
  const childIds = (Array.isArray(group.value.children) ? group.value.children : []).filter(
    (child): child is string => typeof child === "string",
  );
  const boneCubes = childIds
    .map((id) => cubes.get(id))
    .filter((cube): cube is Record<string, unknown> => cube !== undefined);
  if (boneCubes.length === 0)
    diagnostics.push(
      diagnostic(
        "geometry_missing",
        `Bone ${contract.id} requires geometry`,
        `${sourcePath}#/elements`,
        contract.id,
        "theatron-humanoid-v1.geometry",
      ),
    );
  const bounds = boundsFor(contract, boneCubes, sourcePath, diagnostics);
  const parentIndex = contract.parent === null ? -1 : boneIndex(indexById, contract.parent);
  const parent = contract.parent === null ? null : BONES[parentIndex];
  return {
    index,
    id: contract.id,
    parentIndex,
    subtreeEndIndex: contract.subtreeEndIndex,
    bind: {
      translation: scaleVec(subtract(contract.pivot, parent?.pivot ?? [0, 0, 0]), 1 / 16),
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    },
    bounds,
    geometrySlot: contract.id,
    materialSlot: "skin",
  };
}

function compileModel(
  model: unknown,
  sourcePath: string,
): { rig: RigV1 | null; diagnostics: GestureBundleDiagnostic[] } {
  const diagnostics: GestureBundleDiagnostic[] = [];
  if (!isRecord(model))
    return {
      rig: null,
      diagnostics: [diagnostic("rig_source_invalid", "Model root must be an object", sourcePath)],
    };
  const metadata = isRecord(model.meta) && isRecord(model.meta.theatron) ? model.meta.theatron : null;
  if (metadata === null)
    return {
      rig: null,
      diagnostics: [
        diagnostic("profile_missing", "Theatron profile metadata is required", `${sourcePath}#/meta/theatron`),
      ],
    };
  validateMetadata(metadata, sourcePath, diagnostics);

  const { groups, referencedCubeIds } = scanOutliner(model, sourcePath, diagnostics);
  const cubes = collectCubes(model, referencedCubeIds, sourcePath, diagnostics);
  const indexById = new Map(BONES.map((bone, index) => [bone.id, index]));
  const compiledBones: RigV1Bone[] = [];

  for (const [index, contract] of BONES.entries()) {
    const group = groups.get(contract.id);
    if (!group) {
      diagnostics.push(
        diagnostic(
          "required_bone_missing",
          `Required bone ${contract.id} is missing`,
          `${sourcePath}#/outliner`,
          contract.id,
          "theatron-humanoid-v1.required-bones",
        ),
      );
      continue;
    }
    compiledBones.push(compileBone(contract, index, group, cubes, indexById, sourcePath, diagnostics));
  }
  for (const id of groups.keys())
    if (!indexById.has(id))
      diagnostics.push(
        diagnostic(
          "bone_unsupported",
          `Unsupported bone ${id}`,
          `${sourcePath}#/outliner`,
          id,
          "theatron-humanoid-v1.required-bones",
        ),
      );
  if (compiledBones.length !== BONES.length) return { rig: null, diagnostics };
  const semanticSource: Omit<RigV1, "schemaVersion" | "compilerVersion" | "sourceSha256"> = {
    profile: "theatron-humanoid-v1",
    coordinateSystem: { handedness: "right", up: "+y", forward: "+z" },
    bones: compiledBones,
    materialSlots: ["skin"],
  };
  const sourceSha256 = createHash("sha256")
    .update(JSON.stringify(canonicalize(semanticSource)))
    .digest("hex");
  return {
    rig: {
      schemaVersion: 1,
      compilerVersion: "gesture-compiler-v1",
      sourceSha256,
      ...semanticSource,
    },
    diagnostics,
  };
}

function validateMetadata(
  metadata: Record<string, unknown>,
  path: string,
  diagnostics: GestureBundleDiagnostic[],
): void {
  const exact: Array<[string, unknown]> = [
    ["profile", "theatron-humanoid-v1"],
    ["schemaVersion", 1],
    ["unitsPerBlock", 16],
  ];
  for (const [key, expected] of exact)
    if (metadata[key] !== expected)
      diagnostics.push(
        diagnostic(
          "profile_mismatch",
          `${key} must be ${String(expected)}`,
          `${path}#/meta/theatron/${key}`,
          undefined,
          "theatron-humanoid-v1.metadata",
        ),
      );
  if (
    !recordEquals(metadata.coordinateSystem, {
      handedness: "right",
      up: "+y",
      forward: "+z",
      rotationUnit: "degrees",
    })
  )
    diagnostics.push(
      diagnostic(
        "coordinate_system_unsupported",
        "Coordinate system must be right-handed, +Y up, +Z forward, in degrees",
        `${path}#/meta/theatron/coordinateSystem`,
        undefined,
        "theatron-humanoid-v1.coordinates",
      ),
    );
  if (
    !recordEquals(metadata.proportions, {
      heightUnits: 32,
      armSpanUnits: 16,
      shoulderPivotY: 24,
      hipPivotY: 12,
    })
  )
    diagnostics.push(
      diagnostic(
        "proportions_unsupported",
        "Humanoid proportions do not match the profile",
        `${path}#/meta/theatron/proportions`,
        undefined,
        "theatron-humanoid-v1.proportions",
      ),
    );
  if (JSON.stringify(metadata.materialSlots) !== JSON.stringify(["skin"]))
    diagnostics.push(
      diagnostic(
        "material_slots_unsupported",
        "RigV1 supports exactly the skin material slot",
        `${path}#/meta/theatron/materialSlots`,
        undefined,
        "theatron-humanoid-v1.material-slots",
      ),
    );
  const requiredGeometry = [...BONES.map((bone) => bone.id), "cloak", "accessory_head"];
  if (JSON.stringify(metadata.geometrySlots) !== JSON.stringify(requiredGeometry))
    diagnostics.push(
      diagnostic(
        "geometry_slots_unsupported",
        "Geometry slots do not match the profile",
        `${path}#/meta/theatron/geometrySlots`,
        undefined,
        "theatron-humanoid-v1.geometry-slots",
      ),
    );
  if (JSON.stringify(metadata.allowedInterpolations) !== JSON.stringify(["linear"]))
    diagnostics.push(
      diagnostic(
        "interpolations_unsupported",
        "The profile supports exactly linear source interpolation",
        `${path}#/meta/theatron/allowedInterpolations`,
        undefined,
        "clip-v1.interpolation",
      ),
    );
  if (JSON.stringify(metadata.markerTypes) !== JSON.stringify(["sound", "particle"]))
    diagnostics.push(
      diagnostic(
        "marker_types_unsupported",
        "The profile supports exactly sound and particle markers",
        `${path}#/meta/theatron/markerTypes`,
        undefined,
        "clip-v1.marker-types",
      ),
    );
  const required = Array.isArray(metadata.requiredFeatures) ? metadata.requiredFeatures : [];
  if (!required.includes("rig-v1"))
    diagnostics.push(
      diagnostic(
        "required_feature_missing",
        "The rig-v1 required feature must be declared",
        `${path}#/meta/theatron/requiredFeatures`,
        undefined,
        "rig-v1.required-features",
      ),
    );
  for (const feature of required)
    if (feature !== "rig-v1")
      diagnostics.push(
        diagnostic(
          "required_feature_unsupported",
          `Required feature ${String(feature)} is unsupported`,
          `${path}#/meta/theatron/requiredFeatures`,
          undefined,
          "rig-v1.required-features",
        ),
      );
  const optional = Array.isArray(metadata.optionalFeatures) ? metadata.optionalFeatures : [];
  for (const feature of optional)
    diagnostics.push(
      diagnostic(
        "optional_feature_ignored",
        `Optional feature ${String(feature)} was ignored`,
        `${path}#/meta/theatron/optionalFeatures`,
        undefined,
        "rig-v1.optional-features",
        "warning",
      ),
    );
  const allowed = new Set([
    "profile",
    "schemaVersion",
    "unitsPerBlock",
    "proportions",
    "coordinateSystem",
    "materialSlots",
    "geometrySlots",
    "allowedInterpolations",
    "markerTypes",
    "requiredFeatures",
    "optionalFeatures",
  ]);
  for (const key of Object.keys(metadata))
    if (!allowed.has(key))
      diagnostics.push(
        diagnostic(
          "unknown_theatron_field",
          `Unknown required Theatron field ${key}`,
          `${path}#/meta/theatron/${key}`,
          undefined,
          "rig-v1.owned-fields",
        ),
      );
}

function boundsFor(
  contract: BoneContract,
  cubes: Record<string, unknown>[],
  sourcePath: string,
  diagnostics: GestureBundleDiagnostic[],
): RigV1Bone["bounds"] {
  let min: Vec3 = [Infinity, Infinity, Infinity];
  let max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const cube of cubes) {
    const owned = isRecord(cube.theatron) ? cube.theatron : null;
    if (owned !== null)
      for (const key of Object.keys(owned))
        if (key !== "geometrySlot" && key !== "materialSlot")
          diagnostics.push(
            diagnostic(
              "unknown_theatron_field",
              `Unknown required geometry field ${key}`,
              `${sourcePath}#/elements`,
              contract.id,
              "rig-v1.owned-fields",
            ),
          );
    if (owned?.geometrySlot !== contract.id || owned?.materialSlot !== "skin")
      diagnostics.push(
        diagnostic(
          "geometry_slot_unsupported",
          `Geometry for ${contract.id} must use slot ${contract.id} and material skin`,
          `${sourcePath}#/elements`,
          contract.id,
          "theatron-humanoid-v1.geometry-slots",
        ),
      );
    const from = vec3(cube.from);
    const to = vec3(cube.to);
    if (from === null || to === null || from.some((value, axis) => value > (to[axis] ?? Number.NaN))) {
      diagnostics.push(
        diagnostic(
          "geometry_bounds_invalid",
          `Geometry bounds for ${contract.id} are invalid`,
          `${sourcePath}#/elements`,
          contract.id,
          "rig-v1.finite-bounds",
        ),
      );
      continue;
    }
    min = min.map((value, axis) => Math.min(value, from[axis] ?? Number.NaN)) as Vec3;
    max = max.map((value, axis) => Math.max(value, to[axis] ?? Number.NaN)) as Vec3;
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return {
    min: scaleVec(subtract(min, contract.pivot), 1 / 16),
    max: scaleVec(subtract(max, contract.pivot), 1 / 16),
  };
}

export function encodeRigV1(rig: RigV1): RigV1Artifact {
  const bytes = encoder.encode(`${JSON.stringify(canonicalize(rig))}\n`);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function decodeRigV1(bytes: Uint8Array): RigV1 {
  const value: unknown = JSON.parse(decoder.decode(bytes));
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.compilerVersion !== "gesture-compiler-v1" ||
    typeof value.sourceSha256 !== "string" ||
    value.profile !== "theatron-humanoid-v1" ||
    !Array.isArray(value.bones) ||
    value.bones.length !== BONES.length
  )
    throw new Error("Invalid RigV1 artifact");
  for (const [index, bone] of value.bones.entries()) {
    if (
      !isRecord(bone) ||
      bone.index !== index ||
      bone.id !== BONES[index]?.id ||
      !Number.isInteger(bone.parentIndex) ||
      !isRecord(bone.bind) ||
      vec3(bone.bind.translation) === null ||
      vec3(bone.bind.scale) === null
    )
      throw new Error("Invalid RigV1 bone");
  }
  return value as unknown as RigV1;
}

function diagnostic(
  code: string,
  message: string,
  path?: string,
  bone?: string,
  rule?: string,
  severity: "error" | "warning" = "error",
): GestureBundleDiagnostic {
  return {
    severity,
    code,
    ...(path ? { path } : {}),
    ...(bone ? { bone } : {}),
    ...(rule ? { rule } : {}),
    message,
  };
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function recordEquals(value: unknown, expected: Record<string, unknown>): boolean {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort(compareCodeUnits);
  const expectedKeys = Object.keys(expected).sort(compareCodeUnits);
  return (
    keys.length === expectedKeys.length &&
    keys.every((key, index) => key === expectedKeys[index] && value[key] === expected[key])
  );
}
function vec3(value: unknown): Vec3 | null {
  return Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
    ? [value[0], value[1], value[2]]
    : null;
}
function sameVec(left: Vec3, right: Vec3): boolean {
  return left.every((value, index) => value === right[index]);
}
function subtract(left: Vec3, right: Vec3): Vec3 {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}
function scaleVec(value: Vec3, scale: number): Vec3 {
  return [value[0] * scale, value[1] * scale, value[2] * scale];
}
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isRecord(value))
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => compareText(a, b))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  return value;
}
function compareDiagnostics(left: GestureBundleDiagnostic, right: GestureBundleDiagnostic): number {
  return (
    compareText(left.path ?? "", right.path ?? "") ||
    compareText(left.code, right.code) ||
    compareText(left.message, right.message)
  );
}
function compareText(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}
