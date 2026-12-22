import { describe, expect, test } from "bun:test";
import { ignoreBrowserRefusal, ignoreBrowserRefusalAsync } from "./ignore-browser-refusal";

const REFUSALS = ["SecurityError", "QuotaExceededError", "NotAllowedError", "InvalidStateError", "NotFoundError"];

describe("ignoreBrowserRefusal", () => {
  test("runs the call and reports it went through", () => {
    let ran = false;
    const went = ignoreBrowserRefusal(() => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(went).toBe(true);
  });

  test.each(REFUSALS)("ignores a %s and reports it did not go through", (name) => {
    const went = ignoreBrowserRefusal(() => {
      throw new DOMException("refused", name);
    });
    expect(went).toBe(false);
  });

  test("propagates an error from our own code", () => {
    expect(() =>
      ignoreBrowserRefusal(() => {
        throw new TypeError("converting circular structure to JSON");
      }),
    ).toThrow(TypeError);
  });

  test("propagates a DOMException that is not a refusal", () => {
    expect(() =>
      ignoreBrowserRefusal(() => {
        throw new DOMException("bad syntax", "SyntaxError");
      }),
    ).toThrow("bad syntax");
  });

  test("propagates a thrown value that is not an error", () => {
    expect(() =>
      ignoreBrowserRefusal(() => {
        throw "refused";
      }),
    ).toThrow();
  });
});

describe("ignoreBrowserRefusalAsync", () => {
  test("lets the call finish and reports it went through", async () => {
    let done = false;
    const went = await ignoreBrowserRefusalAsync(async () => {
      await Promise.resolve();
      done = true;
    });
    expect(done).toBe(true);
    expect(went).toBe(true);
  });

  test.each(REFUSALS)("ignores a rejected %s and reports it did not go through", async (name) => {
    const went = await ignoreBrowserRefusalAsync(() => Promise.reject(new DOMException("denied", name)));
    expect(went).toBe(false);
  });

  test("propagates a rejection from our own code", async () => {
    await expect(ignoreBrowserRefusalAsync(() => Promise.reject(new TypeError("not a function")))).rejects.toThrow(
      TypeError,
    );
  });

  test("propagates a DOMException that is not a refusal", async () => {
    await expect(
      ignoreBrowserRefusalAsync(() => Promise.reject(new DOMException("bad", "SyntaxError"))),
    ).rejects.toThrow("bad");
  });
});
