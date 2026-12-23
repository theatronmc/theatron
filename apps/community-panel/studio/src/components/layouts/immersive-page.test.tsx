import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { Table } from "@/components/ui/table";
import { present } from "@/lib/test-support";
import { ImmersivePage } from "./immersive-page";

function render(markup: string) {
  return present(parseHTML(`<html><body>${markup}</body></html>`).document.body.firstElementChild);
}
const classes = (node: Element | null) => present(node).getAttribute("class") ?? "";

test("the page itself scrolls unless it is asked to fit the viewport", () => {
  const main = render(
    renderToStaticMarkup(
      <ImmersivePage poster={false}>
        <p>Body</p>
      </ImmersivePage>,
    ),
  );
  expect(classes(main)).toContain("overflow-y-auto");
  expect(classes(main.firstElementChild)).not.toContain("lg:h-full");
  expect(main.firstElementChild?.firstElementChild?.tagName).toBe("P");
});

test("a fitted page keeps its frame fixed and scrolls inside it when the window is too short", () => {
  const main = render(
    renderToStaticMarkup(
      <ImmersivePage poster={false} fitViewport>
        <p>Body</p>
      </ImmersivePage>,
    ),
  );
  expect(classes(main)).toContain("overflow-hidden");
  expect(classes(main)).not.toContain("overflow-y-auto");
  const scroller = present(main.firstElementChild);
  expect(classes(scroller)).toContain("overflow-y-auto");
  expect(classes(scroller.firstElementChild)).toContain("lg:h-full");
  expect(classes(scroller.firstElementChild)).toContain("lg:min-h-min");
});

test("the table container takes extra classes and keeps scrolling sideways", () => {
  const container = render(renderToStaticMarkup(<Table containerClassName="lg:overflow-auto" />));
  expect(classes(container)).toContain("overflow-x-auto");
  expect(classes(container)).toContain("lg:overflow-auto");
});
