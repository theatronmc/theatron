import type { RigV1 } from "./rig-v1.ts";

export function buildRehearsalModels(rig: RigV1) {
  return rig.bones.map((bone) => {
    const key = `theatron:gesture/rehearsal/${bone.id}`;
    const faces = Object.fromEntries(
      ["north", "south", "east", "west", "up", "down"].map((face) => [
        face,
        { uv: [0, 0, 16, 16], texture: "#skin" },
      ]),
    );
    return {
      boneId: bone.id,
      key,
      model: {
        ambientocclusion: false,
        textures: { skin: "theatron:gesture/rehearsal/calibration" },
        elements: [
          {
            from: bone.bounds.min.map((value) => value * 16 + 8),
            to: bone.bounds.max.map((value) => value * 16 + 8),
            faces,
          },
        ],
      },
      item: { model: { type: "minecraft:model", model: key } },
    };
  });
}
