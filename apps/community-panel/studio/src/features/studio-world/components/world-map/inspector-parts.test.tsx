import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { MapPin } from "lucide-react";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";
import { dismissesInspector, MapInspectorPanel } from "./inspector-parts";

const ignore = () => undefined;

test("the map inspector is a named landmark on the floating panel with its own close", () => {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <MapInspectorPanel icon={MapPin} overline="Point of interest" title="Harbour" onClose={ignore}>
        Fields
      </MapInspectorPanel>
    </NextIntlClientProvider>,
  );
  const panel = present(parseHTML(`<html><body>${markup}</body></html>`).document.querySelector("aside"));
  expect(panel.getAttribute("aria-label")).toBe("Point of interest");
  expect(panel.getAttribute("data-slot")).toBe("inspector-panel");
  expect(panel.getAttribute("class")).toContain("glass");
  const header = present(panel.querySelector('[data-slot="inspector-panel-header"]'));
  expect(header.textContent).toContain("Harbour");
  expect(header.querySelector("button")?.getAttribute("aria-label")).toBe("Close");
  expect(panel.querySelector('[data-slot="workspace-panel-body"]')?.textContent).toBe("Fields");
});

test("only an unused Escape from inside the inspector dismisses it", () => {
  const { document } = parseHTML('<html><body><div id="panel"><input></div><div id="menu"></div></body></html>');
  const container = present(document.getElementById("panel"));
  const inside = present(container.querySelector("input"));
  const portalled = present(document.getElementById("menu"));
  const press = (key: string, target: EventTarget, defaultPrevented = false) =>
    dismissesInspector({ key, target, currentTarget: container, defaultPrevented });
  expect(press("Escape", inside)).toBe(true);
  expect(press("Enter", inside)).toBe(false);
  expect(press("Escape", inside, true)).toBe(false);
  expect(press("Escape", portalled)).toBe(false);
});
