export const FLOW_DIRECTION_PRESETS = [
  { value: "stop", x: 0, y: 0, z: 0 },
  { value: "up", x: 0, y: 0.4, z: 0 },
  { value: "down", x: 0, y: -0.4, z: 0 },
  { value: "north", x: 0, y: 0, z: -0.4 },
  { value: "south", x: 0, y: 0, z: 0.4 },
  { value: "east", x: 0.4, y: 0, z: 0 },
  { value: "west", x: -0.4, y: 0, z: 0 },
] as const;

export function flowDirectionPreset(config: Record<string, unknown>) {
  return FLOW_DIRECTION_PRESETS.find(
    (preset) => preset.x === config.x && preset.y === config.y && preset.z === config.z,
  );
}
