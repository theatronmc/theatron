import { expect, test } from "bun:test";
import { badgeVariants } from "./badge";

test("a badge is a rounded pill with a tinted fill and never a border", () => {
  for (const appearance of ["soft", "solid"] as const) {
    const classes = badgeVariants({ tone: "success", appearance }).split(" ");
    expect(classes).toContain("rounded-full");
    expect(classes).not.toContain("rounded-xs");
    expect(classes).not.toContain("border");
    expect(classes.some((name) => name.startsWith("border-"))).toBe(false);
  }
  expect(badgeVariants({ appearance: "soft" })).toContain("color-mix(in_oklch,var(--badge-fill)_12%,transparent)");
});
