import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { compileGestureBundles, GESTURE_SET_COMPILER_VERSION } from "../packages/gesture-compiler/src/index.ts";
import { GESTURE_TALK_ID } from "@apeyron-engineering/shared-types";

type Point = [number, number, number];

function humanoid() {
  const elements: object[] = [];
  const geometrySlots: string[] = [];
  function bone(id: string, origin: Point, from: Point, to: Point) {
    geometrySlots.push(id);
    const uuid = "cube-" + id;
    elements.push({ uuid, from, to, theatron: { geometrySlot: id, materialSlot: "skin" } });
    return {
      uuid: "bone-" + id.replaceAll("_", "-"),
      origin,
      rotation: [0, 0, 0],
      theatron: { boneId: id },
      children: [uuid] as (string | object)[],
    };
  }
  const root = bone("root", [0, 0, 0], [0, 0, 0], [0, 0, 0]);
  const torso = bone("torso", [0, 16, 0], [-4, 12, -2], [4, 24, 2]);
  root.children.push(torso);
  torso.children.push(bone("head", [0, 28, 0], [-4, 24, -4], [4, 32, 4]));
  function limb(name: string, x: number, y: number) {
    const side = x > 0 ? "left" : "right";
    const upper = bone(side + "_upper_" + name, [x, y, 0], [x - 2, y - 8, -2], [x + 2, y, 2]);
    upper.children.push(bone(side + "_lower_" + name, [x, y - 8, 0], [x - 2, y - 12, -2], [x + 2, y - 8, 2]));
    return upper;
  }
  torso.children.push(limb("arm", 6, 24), limb("arm", -6, 24));
  root.children.push(limb("leg", 2, 12), limb("leg", -2, 12));
  const theatron = {
    schemaVersion: 1,
    profile: "theatron-humanoid-v1",
    unitsPerBlock: 16,
    coordinateSystem: { handedness: "right", up: "+y", forward: "+z", rotationUnit: "degrees" },
    proportions: { heightUnits: 32, armSpanUnits: 16, shoulderPivotY: 24, hipPivotY: 12 },
    materialSlots: ["skin"],
    geometrySlots: [...geometrySlots, "cloak", "accessory_head"],
    allowedInterpolations: ["linear"],
    markerTypes: ["sound", "particle"],
    requiredFeatures: ["rig-v1"],
  };
  return { meta: { format_version: "4.10", theatron }, elements, outliner: [root] };
}

export function prepareTalk() {
  const keyframes = [0, 5, 0, -2, 0].map((x, i) => ({
    channel: "rotation",
    time: i / 4,
    interpolation: "linear",
    data_points: [{ x, y: 0, z: 0 }],
  }));
  const talk = {
    length: 1,
    animators: { "bone-head": { keyframes } },
    theatron: { clipId: GESTURE_TALK_ID, mask: ["head"], loopStart: 0, loopEnd: 1, blendIn: 0.1, blendOut: 0.1 },
  };
  const manifest = {
    schemaVersion: 1,
    creator: "Theatron",
    source: "Procedural nod from scripts/dev-gesture.ts",
    licence: "Same as the generator",
    redistributionRights: true,
    publicPackAcknowledged: true,
  };
  const bytes = zipSync(
    {
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "talk.bbmodel": strToU8(JSON.stringify({ ...humanoid(), animations: [talk] })),
    },
    { mtime: new Date(2000, 0, 1), level: 0 },
  );
  const result = compileGestureBundles([bytes]);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const sources = [{ sha256, sizeBytes: bytes.length, clipId: GESTURE_TALK_ID }];
  const output = "apps/engine/dist/gesture";
  mkdirSync(output, { recursive: true });
  writeFileSync(output + "/" + sha256 + ".zip", bytes);
  writeFileSync(output + "/sources.json", JSON.stringify({ compilerVersion: GESTURE_SET_COMPILER_VERSION, sources }));
}
