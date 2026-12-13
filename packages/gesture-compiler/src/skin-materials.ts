/*
 * Skin-independent Gesture materials (ADR-0112). The pixel encoding (one one-pixel element per
 * skin pixel, each tinted from the item's `custom_model_data` colors, and an overlay pixel switched
 * between empty, translucent and opaque by a `custom_model_data` float) is ported from DynamicUV,
 * Copyright (c) 2025 toxicity188, MIT licence; see THIRD_PARTY_NOTICES.md in this package.
 */
import { createHash } from "node:crypto";
import { canonicalize, type RigV1, type RigV1Artifact } from "./rig-v1.ts";

type Face = "north" | "south" | "east" | "west" | "up" | "down";
type Vec3 = [number, number, number];
/** A skin pixel as [column, row] in the 64×64 skin. */
type SkinPixel = [number, number];
type SkinVariant = "classic" | "slim";
interface SkinSlot {
  base: [number, number];
  overlay: [number, number];
  width: number;
  height: number;
  depth: number;
  offset: number;
  length: number;
}
interface PixelQuad {
  pixel: SkinPixel;
  face: Face;
  from: Vec3;
  to: Vec3;
}

const SLOTS: Record<string, SkinSlot> = {
  head: {
    base: [0, 0],
    overlay: [32, 0],
    width: 8,
    height: 8,
    depth: 8,
    offset: 0,
    length: 8,
  },
  torso: {
    base: [16, 16],
    overlay: [16, 32],
    width: 8,
    height: 12,
    depth: 4,
    offset: 0,
    length: 12,
  },
  right_upper_arm: {
    base: [40, 16],
    overlay: [40, 32],
    width: 4,
    height: 12,
    depth: 4,
    offset: 0,
    length: 8,
  },
  right_lower_arm: {
    base: [40, 16],
    overlay: [40, 32],
    width: 4,
    height: 12,
    depth: 4,
    offset: 8,
    length: 4,
  },
  left_upper_arm: {
    base: [32, 48],
    overlay: [48, 48],
    width: 4,
    height: 12,
    depth: 4,
    offset: 0,
    length: 8,
  },
  left_lower_arm: {
    base: [32, 48],
    overlay: [48, 48],
    width: 4,
    height: 12,
    depth: 4,
    offset: 8,
    length: 4,
  },
  right_upper_leg: {
    base: [0, 16],
    overlay: [0, 32],
    width: 4,
    height: 12,
    depth: 4,
    offset: 0,
    length: 8,
  },
  right_lower_leg: {
    base: [0, 16],
    overlay: [0, 32],
    width: 4,
    height: 12,
    depth: 4,
    offset: 8,
    length: 4,
  },
  left_upper_leg: {
    base: [16, 48],
    overlay: [0, 48],
    width: 4,
    height: 12,
    depth: 4,
    offset: 0,
    length: 8,
  },
  left_lower_leg: {
    base: [16, 48],
    overlay: [0, 48],
    width: 4,
    height: 12,
    depth: 4,
    offset: 8,
    length: 4,
  },
};

/**
 * Where Minecraft lays a face's `uv` rectangle on an element (`BlockElement#uvsByFace`): the plane
 * the face sits on, and for each of u and v the axis it runs along and whether its first value sits
 * at the element's max corner. A reversed `uv` pair mirrors along that axis.
 */
const FACE_AXES: Record<
  Face,
  { plane: [number, "min" | "max"]; u: [number, boolean]; v: [number, boolean] }
> = {
  west: { plane: [0, "min"], u: [2, false], v: [1, true] },
  east: { plane: [0, "max"], u: [2, true], v: [1, true] },
  north: { plane: [2, "min"], u: [0, true], v: [1, true] },
  south: { plane: [2, "max"], u: [0, false], v: [1, true] },
  up: { plane: [1, "max"], u: [0, false], v: [2, false] },
  down: { plane: [1, "min"], u: [0, false], v: [2, true] },
};

const SKIN_INDEX_COMPILER_VERSION = "gesture-compiler-v1";
// Item-model textures are stitched from the default `blocks` atlas, which only scans the `block/`
// and `item/` texture directories. Keeping the pixels under `item/` avoids owning an
// `atlases/blocks.json` merge point in the central pack (owner rehearsal, 2026-09-11).
const PIXEL_TEXTURE = "theatron:item/gesture/pixel";
const TRANSLUCENT_PIXEL_TEXTURE = "theatron:item/gesture/pixel_translucent";
/** 16×16 opaque white and 16×16 white at alpha 128: the client tints both per element. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQoz2P4TyJgGNUwqmH4agAAr639H5UeHUkAAAAASUVORK5CYII=",
  "base64",
);
const TRANSLUCENT_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAGklEQVQ4y2P4//9/AyWYYdSAUQNGDRguBgAAFOl9LmO5f3kAAAAASUVORK5CYII=",
  "base64",
);

/**
 * The pixel models every pack carries once, whatever skins its targets wear: for each visible bone
 * (classic, and slim for the arms) a base model with one tint index per base-layer skin pixel, one
 * translucent and one opaque model per overlay pixel, and an item definition feeding them from the
 * item's `custom_model_data`. The skin index names the skin pixel behind every tint index; the
 * plugin samples skins through it and derives no layout of its own.
 */
export function buildGestureSkinMaterials(rig: RigV1): {
  files: Record<string, Uint8Array>;
  skinIndex: RigV1Artifact;
} {
  const files: Record<string, Uint8Array> = {
    "assets/theatron/textures/item/gesture/pixel.png": PIXEL_PNG,
    "assets/theatron/textures/item/gesture/pixel_translucent.png":
      TRANSLUCENT_PIXEL_PNG,
  };
  const items = [];
  for (const bone of rig.bones) {
    if (bone.id === "root") continue;
    const slot = SLOTS[bone.id];
    if (!slot) throw new Error("skin.geometry-slot");
    const variants: SkinVariant[] = bone.id.endsWith("_arm")
      ? ["classic", "slim"]
      : ["classic"];
    for (const variant of variants) {
      const [base, overlay] = [false, true].map((isOverlay) =>
        pixelQuads(bone.id, bone.bounds, slot, variant, isOverlay),
      ) as [PixelQuad[], PixelQuad[]];
      const key = `gesture/pixel/${variant}/${bone.id}`;
      const model = (name: string) => `theatron:${key}/${name}`;
      const write = (path: string, value: unknown) => {
        files[path] = Buffer.from(`${JSON.stringify(value)}\n`);
      };
      write(`assets/theatron/models/${key}/base.json`, pixelModel(PIXEL_TEXTURE, base));
      overlay.forEach((quad, j) => {
        write(`assets/theatron/models/${key}/o${j}.json`, pixelModel(PIXEL_TEXTURE, [quad]));
        write(
          `assets/theatron/models/${key}/t${j}.json`,
          pixelModel(TRANSLUCENT_PIXEL_TEXTURE, [quad]),
        );
      });
      // Colors are base ++ overlay; overlay pixel j reads float j: below 1 it is empty, from 1
      // translucent, from 2 opaque, both tinted with color n + j.
      const tint = (index: number) => ({
        type: "minecraft:custom_model_data",
        index,
        default: 0,
      });
      const tinted = (name: string, index: number) => ({
        type: "minecraft:model",
        model: model(name),
        tints: [tint(index)],
      });
      write(`assets/theatron/items/${key}.json`, {
        model: {
          type: "minecraft:composite",
          models: [
            { type: "minecraft:model", model: model("base"), tints: base.map((_, i) => tint(i)) },
            ...overlay.map((_, j) => ({
              type: "minecraft:range_dispatch",
              property: "minecraft:custom_model_data",
              index: j,
              fallback: { type: "minecraft:empty" },
              entries: [
                { threshold: 1, model: tinted(`t${j}`, base.length + j) },
                { threshold: 2, model: tinted(`o${j}`, base.length + j) },
              ],
            })),
          ],
        },
      });
      items.push({
        bone: bone.id,
        variant,
        itemModel: `theatron:${key}`,
        base: base.map((quad) => quad.pixel),
        overlay: overlay.map((quad) => quad.pixel),
      });
    }
  }
  const bytes = Buffer.from(
    `${JSON.stringify(canonicalize({ compilerVersion: SKIN_INDEX_COMPILER_VERSION, items }))}\n`,
  );
  return {
    files,
    skinIndex: { bytes, sha256: createHash("sha256").update(bytes).digest("hex") },
  };
}

/** One quad per skin pixel over every face of the bone's base or overlay box, face by face. */
function pixelQuads(
  boneId: string,
  bounds: RigV1["bones"][number]["bounds"],
  slot: SkinSlot,
  variant: SkinVariant,
  overlay: boolean,
): PixelQuad[] {
  const from = bounds.min.map((value) => value * 16 + 8) as Vec3;
  const to = bounds.max.map((value) => value * 16 + 8) as Vec3;
  const arm = boneId.endsWith("_arm");
  if (arm && variant === "slim") {
    if (boneId.startsWith("left_")) to[0] -= 1;
    else from[0] += 1;
  }
  const width = arm && variant === "slim" ? 3 : slot.width;
  if (
    to[0] - from[0] !== width ||
    to[1] - from[1] !== slot.length ||
    to[2] - from[2] !== slot.depth
  )
    throw new Error(`skin.geometry-mismatch:${boneId}`);
  if (overlay) {
    const inflate = boneId === "head" ? 0.5 : 0.25;
    for (const axis of [0, 2]) {
      from[axis]! -= inflate;
      to[axis]! += inflate;
    }
    if (slot.offset === 0) to[1] += inflate;
    if (slot.offset + slot.length === slot.height) from[1] -= inflate;
  }
  // The template is authored in Blockbench/Bedrock space, which faces +Z. Java item models face
  // -Z like vanilla entity models, and an item display turned to the body yaw shows -Z the way the
  // Citizens body does. Turning the geometry half a circle (x, z -> -x, -z; the same conversion
  // BetterModel applies to Blockbench cubes) keeps left and right where the skin painter put them;
  // rotating the display instead mirrored them (owner rehearsal, 2026-09-11).
  const min: Vec3 = [16 - to[0], from[1], 16 - to[2]];
  const max: Vec3 = [16 - from[0], to[1], 16 - from[2]];
  const quads: PixelQuad[] = [];
  for (const [face, uv] of Object.entries(faces(slot, width, overlay)) as Array<
    [Face, number[]]
  >) {
    const [u1, v1, u2, v2] = uv as [number, number, number, number];
    const axes = FACE_AXES[face];
    // The span of skin pixel `pixel` along one uv axis, as element coordinates on `axis`.
    const along = (
      [axis, fromMax]: [number, boolean],
      first: number,
      last: number,
      pixel: number,
    ): [number, number] => {
      const [start, end] = fromMax ? [max[axis]!, min[axis]!] : [min[axis]!, max[axis]!];
      const [a, b] = [pixel, pixel + 1].map(
        (edge) => start + ((end - start) * (edge - first)) / (last - first),
      ) as [number, number];
      return a < b ? [a, b] : [b, a];
    };
    for (let v = Math.min(v1, v2); v < Math.max(v1, v2); v++)
      for (let u = Math.min(u1, u2); u < Math.max(u1, u2); u++) {
        const quadFrom = [...min] as Vec3;
        const quadTo = [...max] as Vec3;
        const [planeAxis, side] = axes.plane;
        quadFrom[planeAxis] = quadTo[planeAxis] = side === "min" ? min[planeAxis]! : max[planeAxis]!;
        [quadFrom[axes.u[0]], quadTo[axes.u[0]]] = along(axes.u, u1, u2, u);
        [quadFrom[axes.v[0]], quadTo[axes.v[0]]] = along(axes.v, v1, v2, v);
        quads.push({ pixel: [u, v], face, from: quadFrom, to: quadTo });
      }
  }
  return quads;
}

/** Skin-pixel uv rectangles of a box, [u1, v1, u2, v2] per face. */
function faces(slot: SkinSlot, width: number, overlay: boolean): Record<Face, number[]> {
  const [u, v] = overlay ? slot.overlay : slot.base;
  const d = slot.depth;
  const top = v + d + slot.offset;
  const bottom = top + slot.length;
  // Vanilla skin layout in Java model space (front = -Z): the face region sits on the north
  // face, the painter's "right side" region on east and "left side" on west.
  return {
    west: [u + d + width, top, u + d * 2 + width, bottom],
    east: [u, top, u + d, bottom],
    north: [u + d, top, u + d + width, bottom],
    south: [u + d * 2 + width, top, u + d * 2 + width * 2, bottom],
    // Top and bottom turn with the geometry: the front edge of the crown region (v + d) now
    // borders -Z and the painter's right side (u + d) borders +X.
    up: [u + d + width, v + d, u + d, v],
    down: [u + d + width * 2, v, u + d + width, v + d],
  };
}

/** Flat one-face elements on a plain pixel texture; element i reads tint index i. */
function pixelModel(texture: string, quads: PixelQuad[]) {
  return {
    ambientocclusion: false,
    textures: { "0": texture, particle: texture },
    elements: quads.map((quad, tintindex) => ({
      from: quad.from,
      to: quad.to,
      faces: { [quad.face]: { uv: [0, 0, 16, 16], texture: "#0", tintindex } },
    })),
  };
}
