import { expect, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { testMessages } from "@/lib/test-messages";
import { present } from "@/lib/test-support";
import { WorldMapMobileControls } from "./world-map-mobile-controls";
import { WorldMapToolbar } from "./world-map-toolbar";

type Props = ComponentProps<typeof WorldMapToolbar>;

const ignore = () => undefined;

function render(node: ReactNode) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      {node}
    </NextIntlClientProvider>,
  );
  return parseHTML(`<html><body>${markup}</body></html>`).document.body;
}

function toolbar(overrides: Partial<Props> = {}) {
  return render(
    <WorldMapToolbar
      readOnly={false}
      tool="select"
      setTool={ignore}
      setDrawing={ignore}
      tour={{} as Props["tour"]}
      link={{ data: { status: "online" } } as Props["link"]}
      worldName={(key) => key}
      regionCatalog={{ isFetching: false } as Props["regionCatalog"]}
      worlds={[{ worldKey: "harbour" }] as Props["worlds"]}
      selectedWorldStatus="Terrain ready"
      requestWorldSelection={ignore}
      selectedWorldKey="harbour"
      loadingWorlds={false}
      unresolvedCount={2}
      dirty={false}
      onOpenUnresolved={ignore}
      renderControlButton={<button type="button">Render</button>}
      {...overrides}
    />,
  );
}

const names = (nodes: Iterable<Element>) =>
  Array.from(nodes, (node) => node.getAttribute("aria-label") ?? node.textContent);

test("the authoring header carries the tools and every map action", () => {
  const body = toolbar();
  const header = present(body.querySelector('[data-slot="workspace-header"]'));
  const tools = present(header.querySelector('[data-tour="studio-map-tools"] [role="radiogroup"]'));
  expect(tools.getAttribute("aria-label")).toBe("Tools");
  expect(names(tools.querySelectorAll('[role="radio"]'))).toEqual(["Move", "NPC", "Point", "Spawn", "Region"]);
  const actions = present(header.querySelector('[data-slot="workspace-header-actions"]'));
  expect(names(actions.querySelectorAll("button"))).toEqual(["Refresh map", "2 to reassign", "Render", "World"]);
  expect(header.textContent).not.toContain("Terrain ready");
});

test("the read-only header shows the world status instead of editing tools", () => {
  const header = present(
    toolbar({ readOnly: true, unresolvedCount: 0 }).querySelector('[data-slot="workspace-header"]'),
  );
  expect(header.querySelector('[role="radiogroup"]')).toBeNull();
  expect(header.querySelector('[data-slot="workspace-header-content"]')?.textContent).toBe("Terrain ready");
  expect(names(header.querySelectorAll("button"))).toEqual(["Refresh map", "Render", "World"]);
});

test("the phone controls zoom the map and leave the world choice to the header", () => {
  const body = render(<WorldMapMobileControls zoomFromCenter={ignore} fitWholeWorld={ignore} />);
  expect(body.querySelector('[role="combobox"]')).toBeNull();
  expect(names(body.querySelectorAll("button"))).toEqual(["Zoom in", "Zoom out", "Show the whole world"]);
});
