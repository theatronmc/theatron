import { unzlibSync } from "fflate";
import { ITEM_PRESENTATION_LIMITS, normalizeItemModel, type ItemModelVector } from "./item-presentation";

/**
 * glTF 2.0 (Blockbench-style box geometry) → Minecraft Java 1.21.4 item model JSON that
 * `normalizeItemModel` accepts. The glTF origin is the block centre and one glTF unit is one block,
 * which is how Blockbench exports Java models; glTF UVs share the image's top-left origin, so they map
 * to Minecraft UVs by a plain ×16. Every mesh must be an axis-aligned box, optionally turned by one
 * vanilla-legal element rotation (±22.5° or ±45° about one axis) on top of any quarter turns.
 */

export type GltfItemModelDisplayPreset = "handheld" | "none";
export type GltfItemModelOptions = {
  /** Used for texture references (`minecraft:item/<name>` or `<name>_<i>`) and `credit`. */
  name: string;
  /** External buffer/image files keyed by the URI the glTF names. Data URIs and GLB chunks need nothing. */
  resources?: Record<string, Uint8Array>;
  /** A Java model's `display` block (in the glTF's native coordinates) or a preset. Default `handheld`. */
  display?: GltfItemModelDisplayPreset | Record<string, DisplayTransform>;
  /**
   * Quarter-turn/mirror applied to the whole model first, as the new x,y,z in terms of the old axes
   * (e.g. `"-z,-y,-x"`). The `handheld` preset expects vanilla sprite layout: flat in XY, thin on Z,
   * grip bottom-left, tip top-right.
   */
  orient?: string;
  /** Longest side, in sprite pixels, the `handheld` preset fits the model to in hand. 16 = sword; a knife wants ~10. */
  handSize?: number;
  /**
   * Degrees the model is turned about Z in hand, before the preset pose. Sprites are drawn diagonally;
   * a model modelled lying along X wants 45 to be held the same way.
   */
  tilt?: number;
  /**
   * Size of one glTF unit. Blockbench exports blocks; Sketchfab re-exports of Blockbench models carry
   * pixels. `auto` (default) reads anything wider than 4 units as pixels.
   */
  units?: "blocks" | "pixels" | "auto";
  /** Replaces the default `credit` line, e.g. a CC-BY attribution. */
  credit?: string;
};
export type GltfItemModelTexture = { reference: string; fileName: string; mimeType: string; bytes: Uint8Array };
export type GltfItemModelResult = {
  model: Record<string, unknown>;
  textures: GltfItemModelTexture[];
  warnings: string[];
};
export class GltfItemModelError extends Error {}

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3];
type DisplayTransform = { rotation?: ItemModelVector; translation?: ItemModelVector; scale?: ItemModelVector };

const EPS = 1e-3;
const RANGE = { min: -16, max: 32 } as const;
const round = (n: number) => {
  const r = Math.round(n * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};
const component = (values: readonly number[], index: number): number => values[index] ?? Number.NaN;
type Axis = 0 | 1 | 2;
const AXIS: readonly Axis[] = [0, 1, 2];
const perAxis = (f: (axis: Axis) => number): Vec3 => [f(0), f(1), f(2)];

// ---- container parsing --------------------------------------------------------------------------

type Gltf = {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: Array<{ name?: string; primitives: GltfPrimitive[] }>;
  accessors?: GltfAccessor[];
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }>;
  buffers?: Array<{ uri?: string; byteLength: number }>;
  materials?: Array<{
    name?: string;
    pbrMetallicRoughness?: { baseColorTexture?: { index: number; texCoord?: number } };
    extensions?: { KHR_materials_pbrSpecularGlossiness?: { diffuseTexture?: { index: number; texCoord?: number } } };
  }>;
  textures?: Array<{ source?: number }>;
  images?: Array<{ name?: string; uri?: string; mimeType?: string; bufferView?: number }>;
};
type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: Vec3;
  rotation?: [number, number, number, number];
  scale?: Vec3;
};
type GltfPrimitive = { mode?: number; attributes: Record<string, number>; indices?: number; material?: number };
type GltfAccessor = {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: unknown;
};

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Accepts a parsed .gltf object, .gltf text, or .glb bytes. */
export function parseGltfContainer(input: unknown): { gltf: Gltf; bin?: Uint8Array } {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength >= 12 && view.getUint32(0, true) === 0x46546c67) {
      let offset = 12;
      let gltf: Gltf | undefined;
      let bin: Uint8Array | undefined;
      while (offset + 8 <= bytes.byteLength) {
        const length = view.getUint32(offset, true);
        const type = view.getUint32(offset + 4, true);
        const chunk = bytes.subarray(offset + 8, offset + 8 + length);
        if (type === 0x4e4f534a) gltf = JSON.parse(new TextDecoder().decode(chunk)) as Gltf;
        else if (type === 0x004e4942) bin = chunk;
        offset += 8 + length;
      }
      if (!gltf) throw new GltfItemModelError("GLB without a JSON chunk.");
      return { gltf, bin };
    }
    return parseGltfContainer(new TextDecoder().decode(bytes));
  }
  if (typeof input === "string") return { gltf: JSON.parse(input) as Gltf };
  if (input && typeof input === "object") return { gltf: input };
  throw new GltfItemModelError("Unreadable glTF input.");
}

function bufferBytes(gltf: Gltf, index: number, bin: Uint8Array | undefined, resources: Record<string, Uint8Array>) {
  const buffer = gltf.buffers?.[index];
  if (!buffer) throw new GltfItemModelError(`Missing buffer ${index}.`);
  if (buffer.uri === undefined) {
    if (!bin) throw new GltfItemModelError(`Buffer ${index} has no URI and no GLB chunk.`);
    return bin;
  }
  if (buffer.uri.startsWith("data:")) return decodeBase64(buffer.uri.slice(buffer.uri.indexOf(",") + 1));
  const external = resources[buffer.uri] ?? resources[decodeURIComponent(buffer.uri)];
  if (!external) throw new GltfItemModelError(`Missing external file: ${buffer.uri}.`);
  return external;
}

function bufferViewAt(gltf: Gltf, index: number): NonNullable<Gltf["bufferViews"]>[number] {
  const bufferView = gltf.bufferViews?.[index];
  if (!bufferView) throw new GltfItemModelError(`Missing buffer view ${index}.`);
  return bufferView;
}

function accessorCount(gltf: Gltf, index: number): number {
  const accessor = gltf.accessors?.[index];
  if (!accessor) throw new GltfItemModelError(`Missing accessor ${index}.`);
  return accessor.count;
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function readAccessor(
  gltf: Gltf,
  index: number,
  bin: Uint8Array | undefined,
  resources: Record<string, Uint8Array>,
): number[][] {
  const accessor = gltf.accessors?.[index];
  if (!accessor) throw new GltfItemModelError(`Missing accessor ${index}.`);
  if (accessor.sparse) throw new GltfItemModelError(`Sparse accessor not supported (${index}).`);
  const width = COMPONENTS[accessor.type];
  const size = COMPONENT_BYTES[accessor.componentType];
  if (!width || !size) throw new GltfItemModelError(`Accessor format not supported (${index}).`);
  if (accessor.bufferView === undefined) return Array.from({ length: accessor.count }, () => new Array(width).fill(0));
  const bufferView = bufferViewAt(gltf, accessor.bufferView);
  const bytes = bufferBytes(gltf, bufferView.buffer, bin, resources);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stride = bufferView.byteStride ?? width * size;
  const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const read = (at: number): number => {
    switch (accessor.componentType) {
      case 5126:
        return view.getFloat32(at, true);
      case 5125:
        return view.getUint32(at, true);
      case 5123:
        return accessor.normalized ? view.getUint16(at, true) / 65535 : view.getUint16(at, true);
      case 5121:
        return accessor.normalized ? view.getUint8(at) / 255 : view.getUint8(at);
      case 5122:
        return accessor.normalized ? Math.max(view.getInt16(at, true) / 32767, -1) : view.getInt16(at, true);
      default:
        return accessor.normalized ? Math.max(view.getInt8(at) / 127, -1) : view.getInt8(at);
    }
  };
  return Array.from({ length: accessor.count }, (_v, i) =>
    Array.from({ length: width }, (_c, c) => read(base + i * stride + c * size)),
  );
}

// ---- math ---------------------------------------------------------------------------------------

type Mat4 = number[]; // column-major, as glTF stores it
const IDENTITY4: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) out[c * 4 + r] += component(a, k * 4 + r) * component(b, c * 4 + k);
  return out;
}
function nodeMatrix(node: GltfNode): Mat4 {
  if (node.matrix) return node.matrix;
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}
const apply4 = (m: Mat4, p: readonly number[]): Vec3 => {
  const e = (i: number) => component(m, i);
  const [x, y, z] = [component(p, 0), component(p, 1), component(p, 2)];
  return [
    e(0) * x + e(4) * y + e(8) * z + e(12),
    e(1) * x + e(5) * y + e(9) * z + e(13),
    e(2) * x + e(6) * y + e(10) * z + e(14),
  ];
};
const det3of4 = (m: Mat4) => {
  const e = (i: number) => component(m, i);
  return e(0) * (e(5) * e(10) - e(9) * e(6)) - e(4) * (e(1) * e(10) - e(9) * e(2)) + e(8) * (e(1) * e(6) - e(5) * e(2));
};

const mul3 = (a: Mat3, b: Mat3): Mat3 =>
  a.map((row) => perAxis((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j])) as Mat3;
const apply3 = (m: Mat3, v: Vec3): Vec3 => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Vec3;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const AXES = ["x", "y", "z"] as const;
function axisRotation(axis: 0 | 1 | 2, degrees: number): Mat3 {
  const a = (degrees * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  if (axis === 0)
    return [
      [1, 0, 0],
      [0, c, -s],
      [0, s, c],
    ];
  if (axis === 1)
    return [
      [c, 0, s],
      [0, 1, 0],
      [-s, 0, c],
    ];
  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
}
/** Minecraft display rotation: Quaternionf.rotationXYZ, i.e. Rx·Ry·Rz. */
const displayRotation = (r: Vec3): Mat3 =>
  mul3(mul3(axisRotation(0, r[0]), axisRotation(1, r[1])), axisRotation(2, r[2]));

type ElementRotationCandidate = { axis: 0 | 1 | 2; angle: number } | null;
const ELEMENT_ROTATIONS: ElementRotationCandidate[] = [
  null,
  ...([0, 1, 2] as const).flatMap((axis) => [22.5, -22.5, 45, -45].map((angle) => ({ axis, angle }))),
];
/** ±45° boxes also fit ∓45°; try the rotation closest to the node's own first so faces keep their names. */
function rotationCandidates(world: Mat4) {
  const column = (c: number): Vec3 => {
    const v: Vec3 = [component(world, c * 4), component(world, c * 4 + 1), component(world, c * 4 + 2)];
    const length = Math.hypot(...v) || 1;
    return [v[0] / length, v[1] / length, v[2] / length];
  };
  const columns: [Vec3, Vec3, Vec3] = [column(0), column(1), column(2)];
  const distance = (candidate: ElementRotationCandidate) => {
    const q = candidate ? axisRotation(candidate.axis, candidate.angle) : axisRotation(0, 0);
    let sum = 0;
    for (const r of AXIS) for (const c of AXIS) sum += (q[r][c] - columns[c][r]) ** 2;
    return sum;
  };
  return [...ELEMENT_ROTATIONS].sort((a, b) => distance(a) - distance(b));
}

function orientMatrix(orient: string | undefined): Mat4 {
  if (!orient) return IDENTITY4;
  const parts = orient.split(",").map((p) => p.trim().toLowerCase());
  const rows = parts.map((p): Vec3 | null => {
    const match = /^([+-]?)([xyz])$/.exec(p);
    const sign = match?.[1];
    const axis = match?.[2];
    if (axis === undefined) return null;
    const row: Vec3 = [0, 0, 0];
    row["xyz".indexOf(axis)] = sign === "-" ? -1 : 1;
    return row;
  });
  const [a, b, c] = rows;
  if (rows.length !== 3 || !a || !b || !c || new Set(parts.map((p) => p.replace(/^[+-]/, ""))).size !== 3)
    throw new GltfItemModelError(`Invalid orient "${orient}": use three signed axes, e.g. "-z,-y,-x".`);
  return [a[0], b[0], c[0], 0, a[1], b[1], c[1], 0, a[2], b[2], c[2], 0, 0, 0, 0, 1];
}

// ---- faces --------------------------------------------------------------------------------------

type Direction = "north" | "east" | "south" | "west" | "up" | "down";
/** Plane + the box axes the texture's u and v run along, as vanilla's default face UVs define them. */
const FACES: Record<Direction, { axis: Axis; max: boolean; u: [Axis, 1 | -1]; v: [Axis, 1 | -1] }> = {
  north: { axis: 2, max: false, u: [0, -1], v: [1, -1] },
  south: { axis: 2, max: true, u: [0, 1], v: [1, -1] },
  east: { axis: 0, max: true, u: [2, -1], v: [1, -1] },
  west: { axis: 0, max: false, u: [2, 1], v: [1, -1] },
  up: { axis: 1, max: true, u: [0, 1], v: [2, 1] },
  down: { axis: 1, max: false, u: [0, 1], v: [2, -1] },
};
const DIRECTION_ORDER: Direction[] = ["north", "east", "south", "west", "up", "down"];
function directionOf(n: Vec3): Direction | null {
  const length = Math.hypot(...n);
  if (length < 1e-9) return null;
  const [x, y, z] = n.map((c) => c / length) as Vec3;
  if (Math.abs(x) > 0.999) return x > 0 ? "east" : "west";
  if (Math.abs(y) > 0.999) return y > 0 ? "up" : "down";
  if (Math.abs(z) > 0.999) return z > 0 ? "south" : "north";
  return null;
}

/**
 * Vanilla maps face vertex i (0 top-left, 1 bottom-left, 2 bottom-right, 3 top-right, in the face's own
 * u/v frame) to uv corner (i + rotation/90) % 4 of [u1,v1],[u1,v2],[u2,v2],[u2,v1]. Solve the inverse.
 */
function solveFaceUv(corners: FaceUvCorners): { uv: [number, number, number, number]; rotation: number } | null {
  const [c0, c1, c2, c3] = corners;
  const rotations: FaceUvCorners[] = [corners, [c3, c0, c1, c2], [c2, c3, c0, c1], [c1, c2, c3, c0]];
  for (const [r, [f0, f1, f2, f3]] of rotations.entries()) {
    const same = (a: number, b: number) => Math.abs(a - b) < EPS;
    if (same(f0[0], f1[0]) && same(f2[0], f3[0]) && same(f0[1], f3[1]) && same(f1[1], f2[1]))
      return { uv: [round(f0[0]), round(f0[1]), round(f2[0]), round(f2[1])], rotation: r * 90 };
  }
  return null;
}

// ---- conversion ---------------------------------------------------------------------------------

type Element = {
  name?: string;
  from: Vec3;
  to: Vec3;
  rotation?: { angle: number; axis: "x" | "y" | "z"; origin: Vec3 };
  faces: Partial<Record<Direction, { uv: [number, number, number, number]; texture: string; rotation?: number }>>;
};

type FaceUvCorners = [[number, number], [number, number], [number, number], [number, number]];
type Triangle = { points: [Vec3, Vec3, Vec3]; uvs: [number, number][]; texture: string };
type FaceCorner = { point: Vec3; uv: [number, number]; texture: string };
type ElementFace = NonNullable<Element["faces"][Direction]>;
type InwardFace = { direction: Direction; plane: number; face: ElementFace };
type FaceOutcome =
  | { status: "invalid" }
  | { status: "skip" }
  | { status: "solved"; face: ElementFace; inverted: boolean; plane: number };
type GltfSource = { gltf: Gltf; bin: Uint8Array | undefined; resources: Record<string, Uint8Array> };
type ImageKeyFor = (materialIndex: number | undefined, label: string) => { key: string; texCoord: number } | null;
type MeshGeometry = { triangles: Triangle[]; worldPoints: Vec3[]; hiddenFaces: number };
type MeshShape = {
  triangles: Triangle[];
  worldPoints: Vec3[];
  center: Vec3;
  mirrored: boolean;
  label: string;
  nodeName: string | undefined;
  warnings: string[];
};

function attributeIndex(primitive: GltfPrimitive, name: string): number | undefined {
  return primitive.attributes[name];
}

function pixelPositions(source: GltfSource, accessor: number, world: Mat4, pixelsPerUnit: number): Vec3[] {
  return readAccessor(source.gltf, accessor, source.bin, source.resources).map(
    (p) => apply4(world, p).map((c) => c * pixelsPerUnit + 8) as Vec3,
  );
}

function addHiddenPrimitive(
  source: GltfSource,
  primitive: GltfPrimitive,
  world: Mat4,
  pixelsPerUnit: number,
  geometry: MeshGeometry,
): void {
  const position = attributeIndex(primitive, "POSITION");
  if (position === undefined) throw new GltfItemModelError("A primitive without POSITION cannot be converted.");
  geometry.worldPoints.push(...pixelPositions(source, position, world, pixelsPerUnit));
  geometry.hiddenFaces += Math.floor(accessorCount(source.gltf, primitive.indices ?? position) / 6);
}

function addTexturedPrimitive(
  source: GltfSource,
  primitive: GltfPrimitive,
  material: { key: string; texCoord: number },
  placement: { world: Mat4; pixelsPerUnit: number; label: string },
  geometry: MeshGeometry,
): void {
  const { key, texCoord } = material;
  const uvAccessor = attributeIndex(primitive, `TEXCOORD_${texCoord}`);
  const position = attributeIndex(primitive, "POSITION");
  if (position === undefined || uvAccessor === undefined)
    throw new GltfItemModelError(`${placement.label}: POSITION and TEXCOORD_${texCoord} are required.`);
  // glTF is centred on the origin; Minecraft pixels are centred on 8.
  const positions = pixelPositions(source, position, placement.world, placement.pixelsPerUnit);
  const uvs = readAccessor(source.gltf, uvAccessor, source.bin, source.resources).map((uv): [number, number] => [
    component(uv, 0) * 16,
    component(uv, 1) * 16,
  ]);
  const indices =
    primitive.indices === undefined
      ? positions.map((_p, i) => i)
      : readAccessor(source.gltf, primitive.indices, source.bin, source.resources).map((v) => component(v, 0));
  const vertexAt = (i: number | undefined) => {
    const point = i === undefined ? undefined : positions[i];
    const uv = i === undefined ? undefined : uvs[i];
    if (!point || !uv) throw new GltfItemModelError(`${placement.label}: index ${i} is outside the mesh.`);
    return { point, uv };
  };
  geometry.worldPoints.push(...positions);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = vertexAt(indices[t]);
    const b = vertexAt(indices[t + 1]);
    const c = vertexAt(indices[t + 2]);
    geometry.triangles.push({ points: [a.point, b.point, c.point], uvs: [a.uv, b.uv, c.uv], texture: key });
  }
}

function collectMeshGeometry(
  source: GltfSource,
  mesh: NonNullable<Gltf["meshes"]>[number],
  placement: { world: Mat4; pixelsPerUnit: number; label: string },
  imageKeyFor: ImageKeyFor,
): MeshGeometry {
  const geometry: MeshGeometry = { triangles: [], worldPoints: [], hiddenFaces: 0 };
  for (const primitive of mesh.primitives) {
    if ((primitive.mode ?? 4) !== 4) throw new GltfItemModelError(`${placement.label}: only triangles are supported.`);
    const material = imageKeyFor(primitive.material, placement.label);
    if (!material) addHiddenPrimitive(source, primitive, placement.world, placement.pixelsPerUnit, geometry);
    else addTexturedPrimitive(source, primitive, material, placement, geometry);
  }
  return geometry;
}

function collectFaceCorners(
  triangles: Triangle[],
  local: (p: Vec3) => Vec3,
  mirrored: boolean,
): Map<Direction, Map<string, FaceCorner>> | null {
  const corners = new Map<Direction, Map<string, FaceCorner>>();
  for (const tri of triangles) {
    const p = tri.points.map(local) as [Vec3, Vec3, Vec3];
    const normal = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    const direction = directionOf(mirrored ? (normal.map((c) => -c) as Vec3) : normal);
    if (Math.hypot(...normal) < 1e-9) continue;
    if (!direction) return null;
    const bucket = corners.get(direction) ?? new Map();
    corners.set(direction, bucket);
    p.forEach((point, i) => {
      const uv = tri.uvs[i];
      if (!uv) return;
      bucket.set(`${point.map((c) => c.toFixed(3)).join(",")}|${uv.map((c) => c.toFixed(3)).join(",")}`, {
        point,
        uv,
        texture: tri.texture,
      });
    });
  }
  return corners;
}

/** Corner slots: 0 (0,0) top-left, 1 (0,1), 2 (1,1), 3 (1,0). */
function orderFaceCorners(
  entries: FaceCorner[],
  face: (typeof FACES)[Direction],
  min: Vec3,
  max: Vec3,
): Array<[number, number] | undefined> {
  const along = ([axis, sign]: [Axis, 1 | -1], point: Vec3) => {
    const size = max[axis] - min[axis];
    if (size < EPS) return null;
    return Math.round(sign > 0 ? (point[axis] - min[axis]) / size : (max[axis] - point[axis]) / size);
  };
  const ordered: Array<[number, number] | undefined> = new Array(4);
  for (const entry of entries) {
    const s = along(face.u, entry.point),
      t = along(face.v, entry.point);
    if (s === null || t === null) break;
    ordered[s === 0 ? (t === 0 ? 0 : 1) : t === 1 ? 2 : 3] = entry.uv;
  }
  return ordered;
}

function solveElementFace(
  direction: Direction,
  bucket: Map<string, FaceCorner>,
  bounds: { min: Vec3; max: Vec3 },
  label: string,
  warnings: string[],
): FaceOutcome {
  const { min, max } = bounds;
  const face = FACES[direction];
  const entries = [...bucket.values()];
  const onPlane = (plane: number) => entries.every((e) => Math.abs(e.point[face.axis] - plane) <= EPS);
  const outward = face.max ? max[face.axis] : min[face.axis];
  const opposite = face.max ? min[face.axis] : max[face.axis];
  const inverted = !onPlane(outward) && onPlane(opposite);
  if (entries.length !== 4 || (!onPlane(outward) && !inverted) || new Set(entries.map((e) => e.texture)).size !== 1)
    return { status: "invalid" };
  const [first] = entries;
  const [c0, c1, c2, c3] = orderFaceCorners(entries, face, min, max);
  if (!c0 || !c1 || !c2 || !c3) {
    warnings.push(`${label}: faccia ${direction} degenere, omessa.`);
    return { status: "skip" };
  }
  const solved = solveFaceUv([c0, c1, c2, c3]);
  if (!solved || !first) return { status: "invalid" };
  return {
    status: "solved",
    face: {
      uv: solved.uv,
      texture: `#${first.texture}`,
      ...(solved.rotation ? { rotation: solved.rotation } : {}),
    },
    inverted,
    plane: opposite,
  };
}

function boxElements(
  nodeName: string | undefined,
  bounds: { min: Vec3; max: Vec3 },
  rotation: Pick<Element, "rotation">,
  parts: { faces: Element["faces"]; inward: InwardFace[] },
): Element[] {
  const { min, max } = bounds;
  const result: Element[] = [];
  if (Object.keys(parts.faces).length)
    result.push({
      ...(nodeName ? { name: nodeName } : {}),
      from: min.map(round) as Vec3,
      to: max.map(round) as Vec3,
      ...rotation,
      faces: parts.faces,
    });
  for (const { direction, plane, face } of parts.inward) {
    const axis = FACES[direction].axis;
    const from = min.map((c, a) => round(a === axis ? plane : c)) as Vec3;
    const to = max.map((c, a) => round(a === axis ? plane : c)) as Vec3;
    result.push({
      ...(nodeName ? { name: `${nodeName}_inner_${direction}` } : {}),
      from,
      to,
      ...rotation,
      faces: { [direction]: face },
    });
  }
  return result;
}

function elementsForRotation(
  candidate: ElementRotationCandidate,
  shape: MeshShape,
): { elements: Element[]; inverted: boolean } | null {
  const { worldPoints, center } = shape;
  const undo = candidate ? axisRotation(candidate.axis, -candidate.angle) : null;
  const local = (p: Vec3) => (undo ? add(apply3(undo, sub(p, center)), center) : p);
  const points = worldPoints.map(local);
  const min = perAxis((a) => Math.min(...points.map((p) => p[a])));
  const max = perAxis((a) => Math.max(...points.map((p) => p[a])));
  const onBox = points.every((p) => AXIS.every((a) => Math.abs(p[a] - min[a]) < EPS || Math.abs(p[a] - max[a]) < EPS));
  if (!onBox) return null;

  const corners = collectFaceCorners(shape.triangles, local, shape.mirrored);
  if (!corners) return null;

  const faces: Element["faces"] = {};
  // An inside-out cube (Blockbench's trick for a hollow, e.g. under a handle) has faces on the
  // opposite plane to their normal. Java faces only show outward, so each becomes a flat element.
  const inward: InwardFace[] = [];
  for (const direction of DIRECTION_ORDER) {
    const bucket = corners.get(direction);
    if (!bucket) continue;
    const outcome = solveElementFace(direction, bucket, { min, max }, shape.label, shape.warnings);
    if (outcome.status === "invalid") return null;
    if (outcome.status === "skip") continue;
    if (outcome.inverted) inward.push({ direction, plane: outcome.plane, face: outcome.face });
    else faces[direction] = outcome.face;
  }
  const rotation = candidate
    ? { rotation: { angle: candidate.angle, axis: AXES[candidate.axis], origin: center.map(round) as Vec3 } }
    : {};
  return {
    elements: boxElements(shape.nodeName, { min, max }, rotation, { faces, inward }),
    inverted: inward.length > 0,
  };
}

export function convertGltfToItemModel(input: unknown, options: GltfItemModelOptions): GltfItemModelResult {
  const { gltf, bin } = parseGltfContainer(input);
  const resources = options.resources ?? {};
  const warnings: string[] = [];
  const imageKeys = new Map<number, string>();
  const elements: Element[] = [];

  const sceneRoots =
    gltf.scenes?.[gltf.scene ?? 0]?.nodes ??
    (gltf.nodes ?? []).map((_n, i) => i).filter((i) => !(gltf.nodes ?? []).some((n) => n.children?.includes(i)));
  // Sketchfab wraps the scene in a node carrying the viewer's free-hand orientation; it is presentation, not model.
  const localMatrix = (node: GltfNode) => {
    if (node.name !== "Sketchfab_model" || (!node.matrix && !node.rotation && !node.translation && !node.scale))
      return nodeMatrix(node);
    const note = "Ignored the Sketchfab presentation rotation (Sketchfab_model node).";
    if (!warnings.includes(note)) warnings.push(note);
    return IDENTITY4;
  };
  const walk = (index: number, parent: Mat4, onMesh: (index: number, node: GltfNode, world: Mat4) => void) => {
    const node = gltf.nodes?.[index];
    if (!node) throw new GltfItemModelError(`Missing node ${index}.`);
    const world = multiply4(parent, localMatrix(node));
    if (node.mesh !== undefined) onMesh(index, node, world);
    for (const child of node.children ?? []) walk(child, world, onMesh);
  };

  // Blockbench exports untextured faces with a fully transparent material; its own Java export omits them.
  const invisible = new Map<number, boolean>();
  let hiddenFaces = 0;
  let invertedCubes = 0;
  const isInvisible = (image: number) => {
    if (!invisible.has(image))
      invisible.set(image, pngIsFullyTransparent(imageBytes(gltf, image, bin, resources).bytes));
    return invisible.get(image)!;
  };

  const imageKeyFor = (materialIndex: number | undefined, label: string) => {
    const material = materialIndex === undefined ? undefined : gltf.materials?.[materialIndex];
    const baseColor =
      material?.pbrMetallicRoughness?.baseColorTexture ??
      material?.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
    const image = baseColor ? gltf.textures?.[baseColor.index]?.source : undefined;
    if (image === undefined)
      throw new GltfItemModelError(
        `${label}: material without a base color texture (flat colors do not exist in Minecraft).`,
      );
    if (isInvisible(image)) return null;
    if (!imageKeys.has(image)) imageKeys.set(image, String(imageKeys.size));
    return { key: imageKeys.get(image)!, texCoord: baseColor!.texCoord ?? 0 };
  };

  function convertMesh(nodeIndex: number, node: GltfNode, world: Mat4): Element[] {
    const nodeLabel = node.name ? ` "${node.name}"` : "";
    const label = `Nodo ${nodeIndex}${nodeLabel}`;
    const mesh = gltf.meshes?.[node.mesh!];
    if (!mesh) throw new GltfItemModelError(`${label}: missing mesh.`);
    const mirrored = det3of4(world) < 0;
    const geometry = collectMeshGeometry({ gltf, bin, resources }, mesh, { world, pixelsPerUnit, label }, imageKeyFor);
    hiddenFaces += geometry.hiddenFaces;
    const { triangles, worldPoints } = geometry;
    if (!worldPoints.length) throw new GltfItemModelError(`${label}: empty mesh.`);

    const center = worldPoints
      .reduce((a, p) => add(a, p), [0, 0, 0] as Vec3)
      .map((c) => c / worldPoints.length) as Vec3;
    const shape: MeshShape = { triangles, worldPoints, center, mirrored, label, nodeName: node.name, warnings };
    for (const candidate of rotationCandidates(world)) {
      const found = elementsForRotation(candidate, shape);
      if (!found) continue;
      if (found.inverted) invertedCubes += 1;
      return found.elements;
    }
    throw new GltfItemModelError(
      `${label}: not an axis-aligned cube with a valid Minecraft rotation (±22.5° or ±45° on a single axis). ` +
        "Free meshes and compound rotations do not exist in Java models.",
    );
  }

  const orientation = orientMatrix(options.orient);
  let pixelsPerUnit = options.units === "pixels" ? 1 : 16;
  if ((options.units ?? "auto") === "auto") {
    const min: Vec3 = [Infinity, Infinity, Infinity],
      max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const root of sceneRoots)
      walk(root, orientation, (_i, node, world) => {
        for (const primitive of gltf.meshes?.[node.mesh!]?.primitives ?? []) {
          const position = attributeIndex(primitive, "POSITION");
          if (position === undefined) continue;
          for (const p of readAccessor(gltf, position, bin, resources)) {
            const moved = apply4(world, p);
            for (const a of AXIS) {
              min[a] = Math.min(min[a], moved[a]);
              max[a] = Math.max(max[a], moved[a]);
            }
          }
        }
      });
    if (Math.max(...AXIS.map((a) => max[a] - min[a])) > 4) {
      pixelsPerUnit = 1;
      warnings.push("glTF units read as pixels (model wider than 4 units).");
    }
  }
  for (const root of sceneRoots)
    walk(root, orientation, (index, node, world) => {
      elements.push(...convertMesh(index, node, world));
    });
  if (invertedCubes)
    warnings.push(
      `${invertedCubes} inverted ${invertedCubes === 1 ? "cube" : "cubes"} (faces pointing inward): each inner face is a zero-thickness plane.`,
    );
  if (hiddenFaces)
    warnings.push(
      `${hiddenFaces} ${hiddenFaces === 1 ? "face" : "faces"} without texture (transparent material) omitted, as Blockbench's Java export does.`,
    );
  if (!elements.length) throw new GltfItemModelError("No mesh in the scene.");
  if (elements.length > ITEM_PRESENTATION_LIMITS.modelElements)
    throw new GltfItemModelError(
      `${elements.length} elements: the maximum is ${ITEM_PRESENTATION_LIMITS.modelElements}.`,
    );
  if (imageKeys.size > ITEM_PRESENTATION_LIMITS.textures)
    throw new GltfItemModelError(`${imageKeys.size} textures: the maximum is ${ITEM_PRESENTATION_LIMITS.textures}.`);

  const displayInput = options.display ?? "handheld";
  const native = boundsOf(elements);
  let display: Record<string, DisplayTransform> | undefined =
    displayInput === "none"
      ? undefined
      : displayInput === "handheld"
        ? handheldDisplay(native, options.handSize ?? 16, options.tilt ?? 0)
        : structuredClone(displayInput);
  display = fitIntoRange(elements, display, warnings);

  const textures: GltfItemModelTexture[] = [];
  const modelTextures: Record<string, string> = {};
  for (const [image, key] of imageKeys) {
    const fileName = imageKeys.size === 1 ? options.name : `${options.name}_${key}`;
    const reference = `minecraft:item/${fileName}`;
    modelTextures[key] = reference;
    textures.push({ reference, fileName: `${fileName}.png`, ...imageBytes(gltf, image, bin, resources) });
  }
  modelTextures.particle = modelTextures["0"]!;

  const model: Record<string, unknown> = {
    credit: options.credit ?? `Converted from glTF by Theatron (${options.name})`,
    textures: modelTextures,
    elements,
    ...(display ? { display } : {}),
  };
  if (!normalizeItemModel(model, "theatron:preview"))
    throw new GltfItemModelError("The converted model does not pass Minecraft 1.21.4 validation.");
  return { model, textures, warnings };
}

function imageBytes(gltf: Gltf, index: number, bin: Uint8Array | undefined, resources: Record<string, Uint8Array>) {
  const image = gltf.images?.[index];
  if (!image) throw new GltfItemModelError(`Missing image ${index}.`);
  let bytes: Uint8Array;
  if (image.bufferView !== undefined) {
    const view = bufferViewAt(gltf, image.bufferView);
    const buffer = bufferBytes(gltf, view.buffer, bin, resources);
    bytes = buffer.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  } else if (image.uri?.startsWith("data:")) {
    bytes = decodeBase64(image.uri.slice(image.uri.indexOf(",") + 1));
  } else if (image.uri) {
    const external = resources[image.uri] ?? resources[decodeURIComponent(image.uri)];
    if (!external) throw new GltfItemModelError(`Missing external texture: ${image.uri}.`);
    bytes = external;
  } else throw new GltfItemModelError(`Image ${index} has no data.`);
  const mimeType = image.mimeType ?? image.uri?.match(/^data:([^;,]+)/)?.[1] ?? "image/png";
  if (mimeType !== "image/png") throw new GltfItemModelError(`Texture ${index} is ${mimeType}: Minecraft needs PNG.`);
  return { mimeType, bytes };
}

// ---- display & range ----------------------------------------------------------------------------

/** `rendered` bounds include rotated corners (for fitting a view); otherwise only what the validator ranges. */
function boundsOf(elements: Element[], rendered = true) {
  const points = !rendered
    ? []
    : elements.flatMap((e) => {
        if (!e.rotation) return [e.from, e.to];
        const r = axisRotation(AXES.indexOf(e.rotation.axis) as 0 | 1 | 2, e.rotation.angle);
        const o = e.rotation.origin;
        return [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
          add(
            apply3(r, sub([i & 1 ? e.to[0] : e.from[0], i & 2 ? e.to[1] : e.from[1], i & 4 ? e.to[2] : e.from[2]], o)),
            o,
          ),
        );
      });
  const raw = elements.flatMap((e) => [e.from, e.to, ...(e.rotation ? [e.rotation.origin] : [])]);
  const all = [...points, ...raw];
  const min = perAxis((a) => Math.min(...all.map((p) => p[a])));
  const max = perAxis((a) => Math.max(...all.map((p) => p[a])));
  return { min, max, center: perAxis((a) => (min[a] + max[a]) / 2) };
}

/** Left-hand transforms are applied mirrored: x translation and y/z rotation negated. */
const isLeft = (context: string) => context.endsWith("_lefthand");
function effective(context: string, t: DisplayTransform) {
  const r = t.rotation ?? [0, 0, 0];
  const tr = t.translation ?? [0, 0, 0];
  return isLeft(context) ? { r: [r[0], -r[1], -r[2]] as Vec3, t: [-tr[0], tr[1], tr[2]] as Vec3 } : { r, t: tr };
}

/**
 * Vanilla item/handheld poses, applied as if the model were a 16 px sprite: every context scales the
 * model down to fit 16 px (8 on the ground) and centres its bounds on the block centre, so a model of any
 * size sits in hand like a sword would. Hands measure the sprite plane (XY); views measure what they show.
 */
function handheldDisplay(
  bounds: ReturnType<typeof boundsOf>,
  handSize: number,
  tilt: number,
): Record<string, DisplayTransform> {
  if (!(handSize > 0 && handSize <= 64)) throw new GltfItemModelError(`Invalid handSize ${handSize} (1–64 px).`);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    sub(
      [
        i & 1 ? bounds.max[0] : bounds.min[0],
        i & 2 ? bounds.max[1] : bounds.min[1],
        i & 4 ? bounds.max[2] : bounds.min[2],
      ],
      bounds.center,
    ),
  );
  const tilted = corners.map((c) => apply3(axisRotation(2, tilt), c));
  const pose = (
    context: string,
    preset: { rotation: Vec3; translation: Vec3; scale: number },
    target: number,
    axes: Axis[],
    measureRotated: boolean,
  ): DisplayTransform => {
    // Rx·Ry·Rz(z + tilt) = preset · Rz(tilt): the model turns about its own Z before the pose.
    const hand = !measureRotated && context !== "head";
    if (hand && tilt)
      preset = {
        ...preset,
        rotation: [preset.rotation[0], preset.rotation[1], preset.rotation[2] + (isLeft(context) ? -tilt : tilt)],
      };
    const { r, t } = effective(context, { rotation: preset.rotation, translation: preset.translation });
    const rotation = displayRotation(r);
    const measured = measureRotated ? corners.map((c) => apply3(rotation, c)) : hand ? tilted : corners;
    const extent = Math.max(
      ...axes.map((a) => Math.max(...measured.map((o) => o[a])) - Math.min(...measured.map((o) => o[a]))),
    );
    const s = preset.scale * Math.min(1, target / Math.max(extent, EPS));
    const next = sub(t, apply3(rotation, sub(bounds.center, [8, 8, 8]).map((c) => c * s) as Vec3));
    return {
      rotation: preset.rotation,
      translation: (isLeft(context) ? [-next[0], next[1], next[2]] : next).map(round) as Vec3,
      scale: [round(s), round(s), round(s)],
    };
  };
  const sprite: Axis[] = [0, 1];
  return {
    thirdperson_righthand: pose(
      "thirdperson_righthand",
      { rotation: [0, -90, 55], translation: [0, 4, 0.5], scale: 0.85 },
      handSize,
      sprite,
      false,
    ),
    thirdperson_lefthand: pose(
      "thirdperson_lefthand",
      { rotation: [0, 90, -55], translation: [0, 4, 0.5], scale: 0.85 },
      handSize,
      sprite,
      false,
    ),
    firstperson_righthand: pose(
      "firstperson_righthand",
      { rotation: [0, -90, 25], translation: [1.13, 3.2, 1.13], scale: 0.68 },
      handSize,
      sprite,
      false,
    ),
    firstperson_lefthand: pose(
      "firstperson_lefthand",
      { rotation: [0, 90, -25], translation: [1.13, 3.2, 1.13], scale: 0.68 },
      handSize,
      sprite,
      false,
    ),
    head: pose("head", { rotation: [0, 180, 0], translation: [0, 13, 7], scale: 1 }, 16, sprite, false),
    gui: pose("gui", { rotation: [30, 225, 0], translation: [0, 0, 0], scale: 1 }, 16, [0, 1], true),
    ground: pose("ground", { rotation: [0, 0, 0], translation: [0, 2, 0], scale: 1 }, 8, [0, 1, 2], true),
    fixed: pose("fixed", { rotation: [0, 180, 0], translation: [0, 0, 0], scale: 1 }, 16, [0, 1], true),
  };
}

/**
 * Pull geometry into Minecraft's [-16, 32] element range: shift when the model fits (48 units),
 * otherwise scale it down about its centre. Display transforms are rewritten so nothing moves in game.
 */
function fitIntoRange(elements: Element[], display: Record<string, DisplayTransform> | undefined, warnings: string[]) {
  const { min, max, center } = boundsOf(elements, false);
  const span = Math.max(...AXIS.map((a) => max[a] - min[a]));
  const k = span > RANGE.max - RANGE.min ? ((RANGE.max - RANGE.min) / span) * 0.999 : 1;
  const d = perAxis((a) => {
    const lo = center[a] + (min[a] - center[a]) * k;
    const hi = center[a] + (max[a] - center[a]) * k;
    return lo < RANGE.min ? RANGE.min - lo : hi > RANGE.max ? RANGE.max - hi : 0;
  });
  if (k === 1 && d.every((c) => c === 0)) return display;
  if (k !== 1)
    warnings.push(
      `Model too large (${round(span)} px): scaled to ×${round(k)}; the display compensates for the scale.`,
    );
  if (d.some((c) => c !== 0))
    warnings.push(
      `Model outside the [-16, 32] range: moved by [${d.map(round).join(", ")}] px; the display compensates.`,
    );
  const move = (p: Vec3) =>
    add(
      perAxis((a) => center[a] + (p[a] - center[a]) * k),
      d,
    ).map(round) as Vec3;
  for (const e of elements) {
    e.from = move(e.from);
    e.to = move(e.to);
    if (e.rotation) e.rotation.origin = move(e.rotation.origin);
  }
  if (!display) {
    warnings.push("No display: the item will look offset in hand. Use the handheld preset or a reference display.");
    return display;
  }
  const out: Record<string, DisplayTransform> = {};
  for (const [context, transform] of Object.entries(display)) {
    const s = transform.scale ?? [1, 1, 1];
    const { r, t } = effective(context, transform);
    const rot = displayRotation(r);
    // T' = T + R·S·(c − 8) − R·(S/k)·(c + d − 8)
    const fromCentre = sub(center, [8, 8, 8]);
    const shiftedFromCentre = sub(add(center, d), [8, 8, 8]);
    const before = apply3(
      rot,
      perAxis((a) => fromCentre[a] * s[a]),
    );
    const after = apply3(
      rot,
      perAxis((a) => (shiftedFromCentre[a] * s[a]) / k),
    );
    const next = sub(add(t, before), after);
    const scale = s.map((c) => round(Math.max(-4, Math.min(4, c / k)))) as Vec3;
    const translation = (isLeft(context) ? [-next[0], next[1], next[2]] : next).map((c) =>
      round(Math.max(-80, Math.min(80, c))),
    ) as Vec3;
    if (s.some((c) => Math.abs(c / k) > 4) || next.some((c) => Math.abs(c) > 80))
      warnings.push(`Display ${context}: values beyond the vanilla limits, clamped.`);
    out[context] = { ...transform, translation, scale };
  }
  return out;
}

type PngInfo = {
  width: number;
  height: number;
  depth: number;
  color: number;
  idat: Uint8Array[];
  trns: Uint8Array | undefined;
};

function readPngChunks(bytes: Uint8Array, view: DataView): PngInfo {
  const info: PngInfo = { width: 0, height: 0, depth: 0, color: 0, idat: [], trns: undefined };
  let offset = 8;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      info.width = view.getUint32(offset + 8);
      info.height = view.getUint32(offset + 12);
      info.depth = chunk[8]!;
      info.color = chunk[9]!;
    } else if (type === "IDAT") info.idat.push(chunk);
    else if (type === "tRNS") info.trns = chunk;
    offset += 12 + length;
  }
  return info;
}

const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c,
    pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function scanlinePredictor(filter: number, a: number, b: number, c: number): number {
  if (filter === 1) return a;
  if (filter === 2) return b;
  if (filter === 3) return (a + b) >> 1;
  if (filter === 4) return paethPredictor(a, b, c);
  return 0;
}

function unfilterScanline(line: Uint8Array, previous: Uint8Array, filter: number, channels: number): void {
  for (let i = 0; i < line.length; i++) {
    const a = i >= channels ? (line[i - channels] ?? 0) : 0,
      b = previous[i] ?? 0,
      c = i >= channels ? (previous[i - channels] ?? 0) : 0;
    line[i] = ((line[i] ?? 0) + scanlinePredictor(filter, a, b, c)) & 0xff;
  }
}

const sample16 = (data: Uint8Array, at: number) => ((data[at] ?? 0) << 8) | (data[at + 1] ?? 0);

function pixelAlpha(color: number, px: Uint8Array, trns: Uint8Array | undefined): number {
  if (color === 6) return px[3] ?? 255;
  if (color === 4) return px[1] ?? 255;
  if (color === 3) {
    const index = px.at(0);
    return trns && index !== undefined && index < trns.length ? (trns[index] ?? 255) : 255;
  }
  if (color === 0) return trns && sample16(trns, 0) === px[0] ? 0 : 255;
  return trns && sample16(trns, 0) === px[0] && sample16(trns, 2) === px[1] && sample16(trns, 4) === px[2] ? 0 : 255;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.length;
  }
  return joined;
}

/** True when every pixel of an 8-bit PNG is fully transparent (the untextured-face material). */
export function pngIsFullyTransparent(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 33 || view.getUint32(0) !== 0x89504e47) return false;
  const { width, height, depth, color, idat, trns } = readPngChunks(bytes, view);
  if (depth !== 8 || !idat.length) return false;
  const channels = PNG_CHANNELS[color];
  if (!channels) return false;
  if ((color === 0 || color === 2) && !trns) return false;
  let raw: Uint8Array;
  try {
    raw = unzlibSync(concatChunks(idat));
  } catch {
    return false;
  }
  const stride = width * channels;
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    unfilterScanline(line, previous, filter, channels);
    for (let x = 0; x < width; x++) {
      const px = line.subarray(x * channels, (x + 1) * channels);
      if (pixelAlpha(color, px, trns) !== 0) return false;
    }
    previous = line;
  }
  return true;
}
