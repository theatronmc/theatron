import { expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "@/en.json";
import { present } from "@/lib/test-support";

let status = "loading";
void mock.module("@/lib/auth", () => ({ useAuth: () => ({ status, user: null, tenants: [] }) }));

function splash(node: ReactNode) {
  const markup = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
  return parseHTML(`<html><body>${markup}</body></html>`).document.querySelector(
    '[role="status"][aria-label="Loading"]',
  );
}

test("the splash starts from the still mark, before motion is known to be allowed", async () => {
  const { BrandLoader } = await import("@/components/brand/brand-loader");
  const video = present(splash(<BrandLoader />)?.querySelector("video"));
  expect(video.getAttribute("src")).toBeNull();
  expect(video.hasAttribute("autoplay")).toBe(false);
});

test("the workspace shows the splash until the session is known, and while it redirects to sign-in", async () => {
  const { default: Workspace } = await import("@/app/workspace/layout");
  for (status of ["loading", "anonymous"])
    expect([status, splash(<Workspace>Servers</Workspace>) !== null]).toEqual([status, true]);
});

test("the sign-in page shows the splash while the session loads and while it opens the workspace", async () => {
  const { default: Login } = await import("@/app/login/page");
  for (status of ["loading", "authenticated"]) expect([status, splash(<Login />) !== null]).toEqual([status, true]);
  status = "anonymous";
  expect(splash(<Login />)).toBeNull();
});
