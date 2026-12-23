import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { present } from "@/lib/test-support";
import { LivePlayerCardSkeleton } from "./live-player-card";

test("the loading card mirrors the player card layout and is hidden from assistive technology", () => {
  const markup = renderToStaticMarkup(<LivePlayerCardSkeleton />);
  const card = present(parseHTML(`<html><body>${markup}</body></html>`).document.body.firstElementChild);
  expect(card.getAttribute("data-slot")).toBe("live-player-card-skeleton");
  expect(card.getAttribute("aria-hidden")).toBe("true");
  expect(card.getAttribute("class")).toContain("min-h-[240px]");
  expect(card.querySelectorAll('[class*="bg-surface-raised/60"]')).toHaveLength(4);
});
