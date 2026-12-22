import type { RuntimeContentItemBody } from "./resource-pack-contract";

export const ITEM_PRESENTATION_LIMITS = {
  /** Custom Items one server holds and one pack compiles: well inside the plugin's 4,096 content resources per publication. */
  items: 1_024,
  textures: 32,
  textureBytes: 2 * 1024 * 1024,
  texturePixels: 16_777_216,
  itemTextureBytes: 32 * 1024 * 1024,
  modelBytes: 512 * 1024,
  modelElements: 768,
} as const;
export const ITEM_PRESENTATION_COMPONENTS = [
  "minecraft:lore",
  "minecraft:rarity",
  "minecraft:enchantment_glint_override",
] as const;

/** Keep existing component-free identities stable; only rendered components enter this projection. */
export function itemPresentationComponents(components: RuntimeContentItemBody["dataComponents"]) {
  const selected: Record<string, unknown> = Object.fromEntries(
    ITEM_PRESENTATION_COMPONENTS.filter((key) => components[key] !== undefined).map((key) => [key, components[key]]),
  );
  const equippable = components["minecraft:equippable"];
  if (equippable?.type === "object" && typeof equippable.value.model === "string") {
    selected["minecraft:equippable"] = {
      type: "object",
      value: { model: equippable.value.model },
    };
  }
  return Object.keys(selected).length ? { dataComponents: selected } : {};
}

export type ItemModelVector = [number, number, number];
export type ItemModelFace = {
  texture: string;
  uv?: [number, number, number, number];
  rotation?: number;
  cullface?: string;
  tintindex?: number;
};
export type ItemModelElement = {
  from: ItemModelVector;
  to: ItemModelVector;
  rotation?: {
    angle: number;
    axis: "x" | "y" | "z";
    origin: ItemModelVector;
    rescale?: boolean;
  };
  shade?: boolean;
  faces: Record<string, ItemModelFace>;
};
/** Parents a generated model may name: flat item, held tool, and the carriers whose state models need their display transform (ADR-0138). */
export const SUPPORTED_ITEM_MODEL_PARENTS = [
  "minecraft:item/generated",
  "minecraft:item/handheld",
  "minecraft:item/handheld_rod",
  "minecraft:item/bow",
  "minecraft:item/crossbow",
  "minecraft:item/fishing_rod",
  "minecraft:item/shield",
] as const;
export type SupportedItemModelParent = (typeof SUPPORTED_ITEM_MODEL_PARENTS)[number];
export type SupportedItemModel = {
  parent?: SupportedItemModelParent;
  textures: Record<string, string>;
  elements?: ItemModelElement[];
  display?: Record<
    string,
    {
      rotation?: ItemModelVector;
      translation?: ItemModelVector;
      scale?: ItemModelVector;
    }
  >;
  gui_light?: "front" | "side";
  ambientocclusion?: boolean;
};
export type ItemModelTextureInspection =
  | { valid: true; references: string[]; aliases: Record<string, string>; inactiveOverrideReferences: string[] }
  | { valid: false; code: "texture-map" | "texture-cycle" | "texture-reference"; reference?: string };
const DIRECTIONS = ["north", "south", "east", "west", "up", "down"];
const DISPLAYS = [
  "thirdperson_righthand",
  "thirdperson_lefthand",
  "firstperson_righthand",
  "firstperson_lefthand",
  "gui",
  "head",
  "ground",
  "fixed",
];
const PARENTS: readonly string[] = SUPPORTED_ITEM_MODEL_PARENTS;
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, allowed: string[]) {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function number(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function vector(value: unknown, length: number, min: number, max: number) {
  return Array.isArray(value) && value.length === length && value.every((n) => number(n, min, max));
}

function resolveTextureReference(
  textures: Record<string, unknown>,
  aliases: Record<string, string>,
  reference: string,
): string | null {
  if (!reference.startsWith("#")) return reference;
  let key = reference.slice(1);
  const seen = new Set<string>();
  const traversed: string[] = [];
  while (true) {
    if (!Object.prototype.hasOwnProperty.call(textures, key)) return null;
    if (seen.has(key)) return "#cycle";
    seen.add(key);
    traversed.push(key);
    const next = textures[key];
    if (typeof next !== "string" || !next.length || next.length > 512) return null;
    if (!next.startsWith("#")) {
      for (const alias of traversed) aliases[alias] = next;
      return next;
    }
    if (next === `#${key}` && /^layer\d+$/.test(key)) {
      for (const alias of traversed) aliases[alias] = key;
      return key;
    }
    key = next.slice(1);
  }
}

type TextureReferenceAdder = (reference: unknown) => ItemModelTextureInspection | null;

function addElementTextures(elements: unknown[], add: TextureReferenceAdder): ItemModelTextureInspection | null {
  for (const element of elements) {
    if (!record(element) || !record(element.faces)) continue;
    for (const face of Object.values(element.faces)) {
      if (!record(face)) continue;
      const failure = add(face.texture);
      if (failure) return failure;
    }
  }
  return null;
}

function addLayerTextures(textures: Record<string, unknown>, add: TextureReferenceAdder) {
  const layers = Object.entries(textures)
    .filter(([key]) => /^layer\d+$/.test(key))
    .map(([key, reference]) => ({ index: Number(key.slice("layer".length)), reference }))
    .sort((left, right) => left.index - right.index);
  if (layers.length < 1 || layers.length > 5 || layers.some((layer, index) => layer.index !== index))
    return { valid: false, code: "texture-map" } as const;
  for (const { reference } of layers) {
    const failure = add(reference);
    if (failure) return failure;
  }
  return null;
}

function inactiveOverrideModels(overrides: unknown): string[] {
  const models: string[] = [];
  if (!Array.isArray(overrides)) return models;
  for (const override of overrides) {
    if (!record(override) || typeof override.model !== "string") continue;
    if (!models.includes(override.model)) models.push(override.model);
  }
  return models;
}

/** Resolve active static texture dependencies without activating model overrides. */
export function inspectItemModelTextures(value: unknown): ItemModelTextureInspection {
  if (!record(value) || !record(value.textures)) return { valid: false, code: "texture-map" };
  const textures = value.textures;
  const aliases: Record<string, string> = {};
  for (const [key, reference] of Object.entries(textures)) {
    if (!/^\w+$/.test(key) || typeof reference !== "string") return { valid: false, code: "texture-map" };
  }
  const used: string[] = [];
  const add: TextureReferenceAdder = (reference) => {
    if (typeof reference !== "string" || !reference.length || reference.length > 512)
      return { valid: false, code: "texture-reference", reference: String(reference) };
    const terminal = resolveTextureReference(textures, aliases, reference);
    if (terminal === "#cycle") return { valid: false, code: "texture-cycle", reference };
    if (!terminal) return { valid: false, code: "texture-reference", reference };
    if (!used.includes(terminal)) used.push(terminal);
    return null;
  };
  const failure = Array.isArray(value.elements)
    ? addElementTextures(value.elements, add)
    : addLayerTextures(textures, add);
  if (failure) return failure;
  if (typeof textures.particle === "string") {
    const particleFailure = add(textures.particle);
    if (particleFailure) return particleFailure;
  }
  const inactiveOverrideReferences = inactiveOverrideModels(value.overrides);
  return used.length
    ? { valid: true, references: used, aliases, inactiveOverrideReferences }
    : { valid: false, code: "texture-reference" };
}

const MODEL_KEYS = [
  "parent",
  "textures",
  "elements",
  "display",
  "gui_light",
  "ambientocclusion",
  "format_version",
  "credit",
  "texture_size",
  "groups",
  "mcmodels",
  "overrides",
];

function hasValidTextureMap(textures: unknown): textures is Record<string, unknown> {
  return (
    record(textures) &&
    !!Object.keys(textures).length &&
    Object.keys(textures).length <= ITEM_PRESENTATION_LIMITS.textures &&
    Object.entries(textures).every(
      ([key, texture]) =>
        /^\w+$/.test(key) && typeof texture === "string" && texture.length > 0 && texture.length <= 512,
    )
  );
}

function hasValidGeometricElements(value: Record<string, unknown>): boolean {
  return (
    Array.isArray(value.elements) &&
    !!value.elements.length &&
    value.elements.length <= ITEM_PRESENTATION_LIMITS.modelElements &&
    value.parent === undefined
  );
}

function isValidElementRotation(r: unknown): boolean {
  return (
    record(r) &&
    keys(r, ["angle", "axis", "origin", "rescale"]) &&
    [-45, -22.5, 0, 22.5, 45].includes(r.angle as number) &&
    ["x", "y", "z"].includes(r.axis as string) &&
    vector(r.origin, 3, -16, 32) &&
    (r.rescale === undefined || typeof r.rescale === "boolean")
  );
}

function isValidElementFace(face: unknown): face is Record<string, unknown> {
  if (
    !record(face) ||
    !keys(face, ["texture", "uv", "rotation", "cullface", "tintindex"]) ||
    typeof face.texture !== "string" ||
    !face.texture.length ||
    face.texture.length > 512
  )
    return false;
  if (face.uv !== undefined && !vector(face.uv, 4, -1024, 1024)) return false;
  if (face.rotation !== undefined && ![0, 90, 180, 270].includes(face.rotation as number)) return false;
  if (face.cullface !== undefined && !DIRECTIONS.includes(face.cullface as string)) return false;
  if (face.tintindex !== undefined && (!number(face.tintindex, -1, 255) || !Number.isInteger(face.tintindex)))
    return false;
  return true;
}

function normalizeElementFaces(
  elementFaces: Record<string, unknown>,
  resolveLayer: (reference: string) => string | undefined,
): Record<string, ItemModelFace> | null {
  const faces: Record<string, ItemModelFace> = {};
  for (const [direction, face] of Object.entries(elementFaces)) {
    if (!isValidElementFace(face)) return null;
    const layer = resolveLayer(face.texture as string);
    if (!layer) return null;
    faces[direction] = { ...face, texture: `#${layer}` };
  }
  return faces;
}

function normalizeModelElement(
  element: unknown,
  resolveLayer: (reference: string) => string | undefined,
): ItemModelElement | null {
  if (
    !record(element) ||
    !keys(element, ["from", "to", "rotation", "shade", "faces", "name"]) ||
    !vector(element.from, 3, -16, 32) ||
    !vector(element.to, 3, -16, 32)
  )
    return null;
  // Signed dimensions are intentional in inverted-hull outlines. Preserve the
  // authored endpoints: sorting them changes face orientation and appearance.
  if (element.shade !== undefined && typeof element.shade !== "boolean") return null;
  if (element.rotation !== undefined && !isValidElementRotation(element.rotation)) return null;
  if (!record(element.faces) || !Object.keys(element.faces).length || !keys(element.faces, DIRECTIONS)) return null;
  const faces = normalizeElementFaces(element.faces, resolveLayer);
  if (!faces) return null;
  const geometry = { ...element };
  delete geometry.name;
  return { ...geometry, faces } as ItemModelElement;
}

function normalizeModelDisplay(rawDisplay: unknown): SupportedItemModel["display"] | null {
  if (!record(rawDisplay)) return null;
  const display = Object.fromEntries(Object.entries(rawDisplay).filter(([context]) => DISPLAYS.includes(context)));
  for (const transform of Object.values(display)) {
    if (!record(transform) || !keys(transform, ["rotation", "translation", "scale"])) return null;
    if (transform.rotation !== undefined && !vector(transform.rotation, 3, -360, 360)) return null;
    if (transform.translation !== undefined && !vector(transform.translation, 3, -80, 80)) return null;
    // Vanilla clamps display scale to ±4; a negative scale mirrors the model (Blockbench off-hand poses).
    if (transform.scale !== undefined && !vector(transform.scale, 3, -4, 4)) return null;
  }
  return Object.keys(display).length ? (display as SupportedItemModel["display"]) : undefined;
}

/** Validate Minecraft Java geometry and bind source texture keys to owned layer slots. Export metadata is inert. */
export function normalizeItemModel(value: unknown, presentationKey: string): SupportedItemModel | null {
  if (!record(value) || !keys(value, MODEL_KEYS)) return null;
  if (value.parent !== undefined && (typeof value.parent !== "string" || !PARENTS.includes(value.parent))) return null;
  if (!hasValidTextureMap(value.textures)) return null;
  const textureInspection = inspectItemModelTextures(value);
  if (!textureInspection.valid || textureInspection.references.length > ITEM_PRESENTATION_LIMITS.textures) return null;
  const geometric = value.elements !== undefined;
  if (!geometric && value.parent === undefined) return null;
  if (geometric && !hasValidGeometricElements(value)) return null;
  const referenceToLayer = new Map(
    textureInspection.references.map((reference, index) => [reference, `layer${index}`]),
  );
  const resolveLayer = (reference: string): string | undefined => {
    const terminal = reference.startsWith("#") ? textureInspection.aliases[reference.slice(1)] : reference;
    return terminal ? referenceToLayer.get(terminal) : undefined;
  };
  const nativeLayerCount = geometric
    ? textureInspection.references.length
    : Object.keys(value.textures).filter((key) => /^layer\d+$/.test(key)).length;
  const modelTextures = Object.fromEntries(
    Array.from({ length: nativeLayerCount }, (_value, index) => [`layer${index}`, presentationKey]),
  );
  const model: SupportedItemModel = { textures: modelTextures };
  if (value.parent !== undefined) model.parent = value.parent as SupportedItemModel["parent"];
  if (geometric) {
    model.textures.particle = presentationKey;
    model.elements = [];
    for (const element of value.elements as unknown[]) {
      const normalized = normalizeModelElement(element, resolveLayer);
      if (!normalized) return null;
      model.elements.push(normalized);
    }
  } else if (typeof value.textures.particle === "string") {
    model.textures.particle = presentationKey;
  }
  if (value.display !== undefined) {
    const display = normalizeModelDisplay(value.display);
    if (display === null) return null;
    if (display) model.display = display;
  }
  if (value.gui_light !== undefined) {
    if (value.gui_light !== "front" && value.gui_light !== "side") return null;
    model.gui_light = value.gui_light;
  }
  if (value.ambientocclusion !== undefined) {
    if (typeof value.ambientocclusion !== "boolean") return null;
    model.ambientocclusion = value.ambientocclusion;
  }
  return model;
}
export function isSupportedItemModel(value: unknown, presentationKey: string): boolean {
  return normalizeItemModel(value, presentationKey) !== null;
}

/** Generated item/ prefix does not consume the authored 96-character path budget. */
export const PRESENTATION_KEY_PATTERN = "^[a-z0-9][a-z0-9_.-]{0,31}:(?:item/)?[a-z0-9][a-z0-9_./-]{0,95}$";
