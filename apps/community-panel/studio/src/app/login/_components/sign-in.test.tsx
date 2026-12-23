import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import { parseHTML } from "linkedom";
import { NextIntlClientProvider } from "next-intl";
import en from "@/en.json";
import { desktopMessages } from "@/lib/desktop-messages";
import { installGlobals, present } from "@/lib/test-support";

const launcher = desktopMessages.en;
const { document, window } = parseHTML("<!doctype html><html><body></body></html>");
const replaced: string[] = [];
let search = "";
let reducedMotion = false;
const answers = new Map<string, { status: number; body: unknown }>();
const sent: { path: string; body: unknown }[] = [];

class FormFields {
  constructor(private readonly form: HTMLFormElement) {}
  get(name: string) {
    return this.form.querySelector(`[name="${name}"]`)?.getAttribute("value") ?? null;
  }
}

const globals: Record<string, unknown> = {
  window,
  document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLIFrameElement: window.HTMLIFrameElement ?? class {},
  FormData: FormFields,
  location: {
    pathname: "/login",
    origin: "http://studio.example.test",
    href: "http://studio.example.test/login",
    get search() {
      return search;
    },
    replace: (to: string) => replaced.push(to),
  },
  matchMedia: () => ({
    matches: reducedMotion,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }),
  getComputedStyle: () => ({ getPropertyValue: () => "", animationName: "none", display: "block" }),
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://studio.example.test");
    const path = pathname.replace(/^\/engine/, "");
    if (init?.body) sent.push({ path, body: JSON.parse(String(init.body)) });
    const { status, body } = answers.get(path) ?? { status: 404, body: {} };
    return Response.json(body, { status });
  },
  IS_REACT_ACT_ENVIRONMENT: true,
};
afterAll(installGlobals(globals));

const { createRoot } = await import("react-dom/client");
const { AuthProvider } = await import("@/lib/auth");
const { default: Login } = await import("@/app/login/page");

let root: ReturnType<typeof createRoot>;
let container: HTMLElement;
beforeEach(() => {
  answers.clear();
  sent.length = 0;
  replaced.length = 0;
  search = "";
  reducedMotion = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const settle = () =>
  act(async () => {
    await Bun.sleep(5);
  });

async function open() {
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale="en" messages={{ ...en, DesktopLogin: launcher }} timeZone="UTC">
        <AuthProvider>
          <Login />
        </AuthProvider>
      </NextIntlClientProvider>,
    ),
  );
  await settle();
}

const buttonNamed = (name: string) =>
  present(
    [...container.querySelectorAll("button")].find((button) =>
      [button.textContent, button.getAttribute("aria-label")].includes(name),
    ),
    name,
  );
const click = async (name: string) => {
  await act(async () => {
    buttonNamed(name).dispatchEvent(new window.Event("click", { bubbles: true }));
  });
  await settle();
};
const alertText = () => container.querySelector('[role="alert"]')?.textContent;

async function signIn() {
  for (const [name, value] of [
    ["email", "owner@example.test"],
    ["password", "synthetic-password"],
  ] as const)
    present(container.querySelector(`[name="${name}"]`)).setAttribute("value", value);
  const form = present(container.querySelector("form"));
  await act(async () => {
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

const user = { sub: "user-1", email: "owner@example.test", role: "owner" };
function sessionOpens() {
  answers.set("/auth/me", { status: 200, body: user });
  answers.set("/api/tenants", { status: 200, body: { items: [{ id: "tenant-1", name: "Acme", active: true }] } });
}

test("signing in sends the two fields and opens the workspace", async () => {
  await open();
  answers.set("/auth/login", { status: 200, body: {} });
  sessionOpens();
  await signIn();
  expect(sent).toEqual([
    { path: "/auth/login", body: { email: "owner@example.test", password: "synthetic-password" } },
  ]);
  expect(replaced).toEqual(["http://studio.example.test/workspace"]);
});

test("a refused password says to check it, and the form can be sent again", async () => {
  await open();
  answers.set("/auth/login", { status: 401, body: {} });
  await signIn();
  expect(alertText()).toBe(en.AuthErrors.invalid_credentials);
  expect(present(container.querySelector('button[type="submit"]')).hasAttribute("disabled")).toBe(false);
  expect(replaced).toEqual([]);
});

test("a password that was accepted is never called wrong when the session cannot be read", async () => {
  await open();
  answers.set("/auth/login", { status: 200, body: {} });
  answers.set("/auth/me", { status: 401, body: {} });
  await signIn();
  expect(alertText()).toBe(en.AuthErrors.unknown);
});

test("the clip plays, and stays on its still frame when the system asks for less motion", async () => {
  await open();
  expect(container.querySelector("video")?.getAttribute("src")).toBe("/mini-clips/app/auth.mp4");
  await act(async () => root.unmount());
  root = createRoot(container);
  reducedMotion = true;
  await open();
  expect(present(container.querySelector("video")).hasAttribute("src")).toBe(false);
});

test("the password can be shown and hidden", async () => {
  await open();
  const type = () => container.querySelector('[name="password"]')?.getAttribute("type");
  expect(type()).toBe("password");
  await click(en.Common.showPassword);
  expect(type()).toBe("text");
  await click(en.Common.hidePassword);
  expect(type()).toBe("password");
});

const callback = "http://127.0.0.1:4321/oauth/callback";
const state = "s".repeat(43);
const code = "c".repeat(43);
function launcherAsks() {
  search = `?${new URLSearchParams({
    desktop_redirect_uri: callback,
    desktop_state: state,
    desktop_code_challenge: "h".repeat(43),
  })}`;
  sessionOpens();
}

test("allowing the Launcher sends its code back to the address that asked", async () => {
  launcherAsks();
  answers.set("/auth/oauth/desktop/authorize", {
    status: 200,
    body: { callbackUrl: `${callback}?state=${state}&code=${code}` },
  });
  await open();
  expect(container.textContent).toContain("owner@example.test");
  await click(launcher.allow);
  expect(sent[0]?.body).toMatchObject({ redirectUri: callback, state, expectedUserId: "user-1" });
  expect(replaced).toEqual([`${callback}?state=${state}&code=${code}`]);
});

test("a callback that points elsewhere is refused and nothing is opened", async () => {
  launcherAsks();
  answers.set("/auth/oauth/desktop/authorize", {
    status: 200,
    body: { callbackUrl: `http://elsewhere.example.test/oauth/callback?state=${state}&code=${code}` },
  });
  await open();
  await click(launcher.allow);
  expect(alertText()).toBe(launcher.failed);
  expect(replaced).toEqual([]);
});

test("cancelling tells the Launcher that access was denied", async () => {
  launcherAsks();
  await open();
  await click(launcher.cancel);
  expect(replaced).toEqual([`${callback}?error=access_denied&state=${state}`]);
});

test("the Launcher's return says whether the sign-in was sent", async () => {
  search = "?launcher=signed-in";
  await open();
  expect(container.querySelector('[role="status"]')?.textContent).toBe(launcher.sent);
});
