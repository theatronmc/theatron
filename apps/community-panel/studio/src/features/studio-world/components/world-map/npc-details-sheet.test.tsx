import { expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { NpcPosition } from "@apeyron-engineering/shared-types";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";

const dialogModule = await import("@/components/ui/dialog");
const kernelModule = await import("@/features/authoring-kernel/public");
void mock.module("@/components/ui/dialog", () => ({
  ...dialogModule,
  Dialog: ({ children }: PropsWithChildren) => <>{children}</>,
  DialogContent: ({ children }: PropsWithChildren) => <div role="dialog">{children}</div>,
  DialogHeader: ({ children }: PropsWithChildren) => <header>{children}</header>,
  DialogTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>,
  DialogDescription: ({ children }: PropsWithChildren) => <div>{children}</div>,
  DialogFooter: ({ children }: PropsWithChildren) => <footer>{children}</footer>,
}));
void mock.module("@/features/authoring-kernel/public", () => ({
  ...kernelModule,
  liveNpcHeadSource: () => null,
  useResolvedNpcHead: () => null,
  NpcHeadAvatar: () => null,
}));

const { NpcDetailsSheet } = await import("./npc-details-sheet");

const text = testMessages.MapNpcDetails;
const npc: NpcPosition = { name: "Harbour master", world: "world", x: 10.4, y: 64, z: -3.2, health: 15, maxHealth: 20 };

function render(live: NpcPosition | null, studioHref?: string) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <NpcDetailsSheet serverId="server" npc={live} studioHref={studioHref} onClose={() => {}} />
    </NextIntlClientProvider>,
  );
  return present(parseHTML(`<html><body>${markup}</body></html>`).document.querySelector('[role="dialog"]'));
}

test("a live NPC shows its name, vitals and position, and links to its Studio page", () => {
  const dialog = render(npc, "/studio/npcs");
  expect(dialog.querySelector("h2")?.textContent).toBe("Harbour master");
  expect(dialog.querySelector("header")?.textContent).toContain(text.badge);
  expect(dialog.textContent).toContain("15 / 20");
  expect(dialog.textContent).toContain("X 10 · Y 64 · Z -3");
  expect(dialog.querySelector("footer a")?.getAttribute("href")).toBe("/studio/npcs");
});

test("an NPC that left says so, and one without a Studio page has no footer", () => {
  const dialog = render(null);
  expect(dialog.textContent).toContain(text.noLongerPresent);
  expect(dialog.textContent).toContain(text.gone);
  expect(dialog.querySelector("footer")).toBeNull();
});
