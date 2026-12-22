import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { Download, Inbox } from "lucide-react";
import { present } from "@/lib/test-support";
import { EmptyState } from "./empty-state";

function render(props: Partial<Parameters<typeof EmptyState>[0]> = {}) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ UiEmptyState: { retry: "Retry" } }}>
      <EmptyState icon={Inbox} title="Nothing here" description="Add the first one." {...props} />
    </NextIntlClientProvider>,
  );
  return present(parseHTML(`<html><body>${markup}</body></html>`).document.body.firstElementChild);
}
const disc = (root: Element) => root.querySelector('[data-slot="empty-state-icon"]');

test("is the neutral, page-sized block by default: a quiet 44 disc, no panel, no role, no fill", () => {
  const root = render();
  expect(root.getAttribute("data-tone")).toBe("neutral");
  expect(root.getAttribute("data-size")).toBe("page");
  expect(root.getAttribute("role")).toBeNull();
  expect(root.getAttribute("data-fill")).toBeNull();
  expect(root.getAttribute("class")).not.toContain("flex-1");
  expect(disc(root)?.getAttribute("class")).toContain("size-control-md");
  expect(disc(root)?.getAttribute("class")).toContain("rounded-full");
  expect(root.querySelector('[data-slot="empty-state-panel"]')).toBeNull();
  expect(root.textContent).toContain("Nothing here");
});

test("keeps the older variant spelling: muted is neutral, create is create", () => {
  expect(render({ variant: "muted" }).getAttribute("data-tone")).toBe("neutral");
  expect(render({ variant: "create" }).getAttribute("data-tone")).toBe("create");
  expect(render({ variant: "create", tone: "neutral" }).getAttribute("data-tone")).toBe("neutral");
});

test("create follows the nesting: radius lg on a page, md inline", () => {
  expect(render({ tone: "create" }).getAttribute("class")).toContain("rounded-lg");
  expect(render({ tone: "create", size: "inline" }).getAttribute("class")).toContain("rounded-md");
});

test("each system tone wears its status colour on a 52 disc, on a glass panel when it is the page", () => {
  const colours = {
    info: "bg-status-info/15",
    success: "bg-status-online/15",
    progress: "bg-status-info/15",
    warning: "bg-status-warning/15",
    error: "bg-destructive/15",
  } as const;
  for (const [tone, colour] of Object.entries(colours)) {
    const root = render({ tone: tone as keyof typeof colours });
    expect([tone, disc(root)?.getAttribute("class")?.includes(colour)]).toEqual([tone, true]);
    expect(disc(root)?.getAttribute("class")).toContain("size-control-lg");
    expect(root.querySelector('[data-slot="empty-state-panel"]')?.getAttribute("class")).toContain("glass");
    const inline = render({ tone: tone as keyof typeof colours, size: "inline" });
    expect(disc(inline)?.getAttribute("class")).toContain("size-control-md");
    expect(inline.querySelector('[data-slot="empty-state-panel"]')).toBeNull();
  }
});

test("success without a glyph draws its check; with one, it shows the glyph", () => {
  expect(render({ tone: "success", icon: undefined }).querySelector(".t-success-check")).not.toBeNull();
  expect(render({ tone: "success" }).querySelector(".t-success-check")).toBeNull();
});

test("progress turns an arc around its disc that stands still under reduced motion, and says it is a status", () => {
  const root = render({ tone: "progress", icon: Download });
  const arc = root.querySelector('[data-slot="empty-state-progress"]');
  expect(arc?.getAttribute("class")).toContain("animate-spin");
  expect(arc?.getAttribute("class")).toContain("motion-reduce:animate-none");
  expect(root.getAttribute("role")).toBe("status");
  expect(render({ tone: "info" }).querySelector('[data-slot="empty-state-progress"]')).toBeNull();
});

test("a system tone without a glyph brings its own; neutral without one shows no disc", () => {
  for (const tone of ["info", "progress", "warning", "error"] as const) {
    expect([tone, disc(render({ tone, icon: undefined })) !== null]).toEqual([tone, true]);
  }
  expect(disc(render({ icon: undefined }))).toBeNull();
});

test("each tone is announced by its role: error alerts, warning, progress and success are a status", () => {
  const roles = {
    neutral: null,
    create: null,
    info: null,
    success: "status",
    progress: "status",
    warning: "status",
    error: "alert",
  };
  for (const [tone, role] of Object.entries(roles)) {
    expect([tone, render({ tone: tone as keyof typeof roles }).getAttribute("role")]).toEqual([tone, role]);
  }
});

test("the title is the empty-state title role in every tone", () => {
  for (const tone of ["neutral", "info", "error"] as const) {
    expect(render({ tone }).querySelector("p")?.getAttribute("class")).toContain("text-body-lg");
  }
});

test("error announces itself; error and warning offer Retry only when they can", () => {
  const withRetry = render({ tone: "error", onRetry: () => {} });
  expect(withRetry.getAttribute("role")).toBe("alert");
  expect(withRetry.querySelector("button")?.textContent).toBe("Retry");
  expect(render({ tone: "warning", onRetry: () => {} }).querySelector("button")?.textContent).toBe("Retry");
  expect(render({ tone: "error" }).querySelector("button")).toBeNull();
  expect(render({ tone: "neutral", onRetry: () => {} }).querySelector("button")).toBeNull();
});

test("fill takes the rest of the page's height on a page, and nothing inline", () => {
  const page = render({ tone: "success", fill: true });
  expect(page.getAttribute("data-fill")).toBe("page");
  expect(page.getAttribute("class")).toContain("flex-1");
  expect(render({ fill: true, size: "inline" }).getAttribute("data-fill")).toBeNull();
});

test("a state rises in: the panel on arrival, the words again when they change", () => {
  const root = render({ tone: "info" });
  expect(root.querySelector('[data-slot="empty-state-panel"]')?.getAttribute("class")).toContain("animate-rise-in");
});

test("the disc is its tinted fill only: no halo, ring or glow, and the panel has no border", () => {
  for (const tone of ["info", "success", "progress", "warning", "error"] as const) {
    const root = render({ tone, icon: undefined });
    const classes = [disc(root), ...present(disc(root)).querySelectorAll("*")]
      .map((node) => node?.getAttribute("class") ?? "")
      .join(" ");
    expect([tone, /shadow|ring-|pulse|glow/.test(classes)]).toEqual([tone, false]);
    expect(root.querySelector('[data-slot="empty-state-panel"]')?.getAttribute("class")).not.toContain("border");
  }
});
