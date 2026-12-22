import { describe, expect, test } from "bun:test";
import { mapYawToSvgRotation } from "./model";

describe("mapYawToSvgRotation", () => {
  test("keeps the sign of a Minecraft yaw: both turn clockwise on the map", () => {
    expect(mapYawToSvgRotation(90)).toBe(90);
    expect(mapYawToSvgRotation(-90)).toBe(-90);
  });

  test("wraps a yaw outside the half turn range", () => {
    expect(mapYawToSvgRotation(270)).toBe(-90);
    expect(mapYawToSvgRotation(180)).toBe(-180);
  });
});
