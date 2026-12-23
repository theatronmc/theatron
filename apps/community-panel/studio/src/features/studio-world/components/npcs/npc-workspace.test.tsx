import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";
import { NpcEmptyState, NpcWorkspace } from "./npc-workspace";

function render(node: ReactNode) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      {node}
    </NextIntlClientProvider>,
  );
  return present(parseHTML(`<html><body>${markup}</body></html>`).document.body);
}

test("the header carries the NPC name as the page heading, its save status and its actions", () => {
  const page = render(
    <NpcWorkspace title="Harbour master" status={<span role="status">Saved</span>} actions={<button>Next</button>}>
      <p>Scene</p>
    </NpcWorkspace>,
  );
  const header = present(page.querySelector('[data-slot="workspace-header"]'));
  expect(header.querySelector("h1")?.textContent).toBe("Harbour master");
  expect(header.querySelector('[role="status"]')?.textContent).toBe("Saved");
  expect(header.querySelector('[data-slot="workspace-header-actions"]')?.textContent).toBe("Next");
  expect(header.textContent).not.toContain("Scene");
});

test("without NPCs the header stays and the empty state links to the map", () => {
  const page = render(
    <NpcWorkspace title="NPCs">
      <NpcEmptyState mapHref="/workspace/servers/example/world?world=world" />
    </NpcWorkspace>,
  );
  expect(page.querySelector('[data-slot="workspace-header"] h1')?.textContent).toBe("NPCs");
  expect(page.querySelector('[data-slot="workspace-header-actions"]')).toBeNull();
  const link = present(page.querySelector("a"));
  expect(link.getAttribute("href")).toBe("/workspace/servers/example/world?world=world");
  expect(link.textContent).toBe(testMessages.NpcRoster.goToMap);
});
