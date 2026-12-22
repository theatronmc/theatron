import { describe, expect, test } from "bun:test";
import { convertFurniture, type FurnitureReport } from "./furniture";

function silentReport(): FurnitureReport {
  return { mapped() {}, approximated() {}, dropped() {}, refused() {}, retract() {} };
}

function convert(config: Record<string, unknown>) {
  return convertFurniture("Mechanics.furniture", config, "theatron:chair", silentReport());
}

describe("furniture offsets", () => {
  test("whitespace around commas does not change a seat", () => {
    const tight = convert({ seat: "1,0,2 90" })?.capability.config;
    expect(tight?.seats).toEqual([{ x: 1, y: 0, z: 2, facing: 2 }]);
    expect(convert({ seat: " 1 , 0 ,2   90 " })?.capability.config).toEqual(tight);
    expect(convert({ seat: "1 ,\t0,\n2 90" })?.capability.config).toEqual(tight);
  });

  test("whitespace around commas does not change a hitbox", () => {
    const tight = convert({ hitboxes: ["0,0,0 1,2"] })?.capability.config;
    expect(tight?.hitboxes).toEqual([{ x: 0, y: 0, z: 0, width: 1, height: 2 }]);
    expect(convert({ hitboxes: ["0 , 0 ,0   1 , 2"] })?.capability.config).toEqual(tight);
  });

  test("whitespace around commas does not change a bed", () => {
    const tight = convert({ bed: "0,0,1 false true" })?.capability.config;
    expect(tight?.beds).toEqual([{ x: 0, y: 0, z: 1, facing: 0, skipNight: false, resetPhantoms: true }]);
    expect(convert({ bed: "0 , 0 , 1 false true" })?.capability.config).toEqual(tight);
  });

  test("an offset with the wrong shape is refused", () => {
    expect(convert({ seat: "1,2", barrier: true })?.capability.config.seats).toBeUndefined();
    expect(convert({ seat: "1,2,3,4", barrier: true })?.capability.config.seats).toBeUndefined();
    expect(convert({ hitboxes: ["0,0,0 1"], barrier: true })?.capability.config.hitboxes).toEqual([
      { x: 0, y: 0, z: 0, width: 1, height: 1 },
    ]);
  });

  test("long runs of whitespace and commas stay linear", () => {
    const hostile = [
      `0,0,0${" ".repeat(100_000)}x`,
      `${" ".repeat(100_000)}x`,
      ",".repeat(100_000),
      ` ,`.repeat(50_000),
    ];
    const started = performance.now();
    for (const text of hostile) {
      expect(
        convert({ seat: text, hitboxes: [text], bed: text, barrier: true })?.capability.config.seats,
      ).toBeUndefined();
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
