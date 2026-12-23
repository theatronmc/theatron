import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { present } from "@/lib/test-support";
import { InspectorPanel } from "./inspector-panel";
import { WorkspaceHeader, WorkspacePanel } from "./workspace-surface";

function render(node: ReactNode) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ UiSheet: { close: "Close" } }}>
      {node}
    </NextIntlClientProvider>,
  );
  return present(parseHTML(`<html><body>${markup}</body></html>`).document.body.firstElementChild);
}
const classes = (node: Element | null) => present(node).getAttribute("class") ?? "";

test("the header lets the pointer through everywhere but its slots", () => {
  const header = render(
    <WorkspaceHeader leading={<button>Open</button>} actions={<button>Save</button>}>
      <h1>Harbour</h1>
    </WorkspaceHeader>,
  );
  expect(header.tagName).toBe("HEADER");
  expect(classes(header)).toContain("pointer-events-none");
  for (const [slot, text] of [
    ["leading", "Open"],
    ["content", "Harbour"],
    ["actions", "Save"],
  ]) {
    const node = header.querySelector(`[data-slot="workspace-header-${slot}"]`);
    expect([slot, node?.textContent]).toEqual([slot, text]);
    expect(classes(node)).toContain("pointer-events-auto");
  }
});

test("the header leaves out empty slots and takes its height from the workspace", () => {
  const header = render(<WorkspaceHeader>Harbour</WorkspaceHeader>);
  expect(header.querySelector('[data-slot="workspace-header-leading"]')).toBeNull();
  expect(header.querySelector('[data-slot="workspace-header-actions"]')).toBeNull();
  expect(classes(header)).toContain("--workspace-header-height,4rem");
});

test("the panel is the landmark it is asked to be, with only its body scrolling", () => {
  for (const as of ["aside", "nav", "section"] as const) {
    const panel = render(
      <WorkspacePanel as={as} aria-label="Pages" heading="Heading" footer="Footer">
        Body
      </WorkspacePanel>,
    );
    expect(panel.tagName).toBe(as.toUpperCase());
    expect(panel.getAttribute("aria-label")).toBe("Pages");
    const body = present(panel.querySelector('[data-slot="workspace-panel-body"]'));
    expect(body.textContent).toBe("Body");
    expect(classes(body)).toContain("overflow-y-auto");
    expect(classes(panel)).toContain("overflow-hidden");
  }
});

test("the inspector is a named landmark on the glass panel", () => {
  const panel = render(
    <InspectorPanel as="aside" aria-label="Settings" title="Guard" destructive="Delete">
      Fields
    </InspectorPanel>,
  );
  expect(classes(panel)).toContain("glass");
  expect(panel.tagName).toBe("ASIDE");
  expect(panel.getAttribute("data-slot")).toBe("inspector-panel");
  expect(panel.querySelector('[data-slot="inspector-panel-header"]')?.textContent).toContain("Guard");
  expect(panel.querySelector('[data-slot="inspector-panel-footer"]')?.textContent).toBe("Delete");
});
