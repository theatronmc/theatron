import { expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { XCircleIcon } from "lucide-react";
import { AuthAlert, AuthNotice, AuthShell } from "./auth-shell";

function render(markup: string) {
  return parseHTML(`<html><body>${markup}</body></html>`).document;
}

test("a notice state is one title: the disc leads the only h1, the body carries no heading of its own", () => {
  const document = render(
    renderToStaticMarkup(
      <AuthShell title="Reset failed" status={{ icon: XCircleIcon, tone: "error" }}>
        <AuthNotice actions={<a href="/forgot-password">Send a new reset link</a>}>
          <p>Missing token.</p>
        </AuthNotice>
      </AuthShell>,
    ),
  );

  expect([...document.querySelectorAll("h1, h2")].map((heading) => heading.textContent)).toEqual(["Reset failed"]);
  expect(document.querySelector('[data-slot="auth-status"]')?.getAttribute("data-tone")).toBe("error");
  expect(document.querySelector('a[href="/forgot-password"]')?.textContent).toBe("Send a new reset link");
});

test("the wordmark is pinned at the top and only the body below it is centred, so a step never moves the logo", () => {
  const document = render(renderToStaticMarkup(<AuthShell title="Sign in">x</AuthShell>));
  expect(document.querySelector("main")?.className).not.toContain("justify-center");
  const body = document.querySelector('[data-slot="auth-body"]');
  expect(body?.className).toContain("justify-center");
  expect(body?.querySelector('a[aria-label="Theatron"]')).toBeNull();
  expect(document.querySelector('main a[aria-label="Theatron"]')).not.toBeNull();
});

test("a success notice draws the check in its disc, and the body sits on a page that slides", () => {
  const document = render(
    renderToStaticMarkup(
      <AuthShell title="Email confirmed" status={{ icon: "check", tone: "success" }}>
        <AuthNotice>
          <p>Welcome.</p>
        </AuthNotice>
      </AuthShell>,
    ),
  );

  const disc = document.querySelector('[data-slot="auth-status"]');
  expect(disc?.getAttribute("data-tone")).toBe("success");
  expect(disc?.querySelector(".t-success-check")).not.toBeNull();
  expect(document.querySelector("h1")?.textContent).toBe("Email confirmed");
  expect(document.querySelector(".t-page-slide .t-page")?.textContent).toContain("Welcome.");
});

test("only a flow that goes back asks for a slide: a plain phase change cross-fades in place", () => {
  const plain = render(renderToStaticMarkup(<AuthShell title="Sign in">x</AuthShell>));
  const flow = render(
    renderToStaticMarkup(
      <AuthShell title="Sign in" direction={-1}>
        x
      </AuthShell>,
    ),
  );
  expect(plain.querySelector(".t-page-slide")?.getAttribute("class")).toContain("--page-exit-enabled:0");
  expect(flow.querySelector(".t-page-slide")?.getAttribute("class")).not.toContain("--page-exit-enabled:0");
  expect(flow.querySelector(".t-page-slide")?.getAttribute("data-direction")).toBe("-1");
});

test("AuthAlert renders when shown, nothing when hidden on mount, and never starts shaking", () => {
  const shown = render(renderToStaticMarkup(<AuthAlert>Wrong password</AuthAlert>));
  expect(shown.querySelector('[role="alert"]')?.textContent).toBe("Wrong password");
  expect(shown.body.innerHTML).not.toContain("is-shaking");
  const hidden = render(renderToStaticMarkup(<AuthAlert show={false}>{null}</AuthAlert>));
  expect(hidden.querySelector('[role="alert"]')).toBeNull();
});

test("the server sends the clip's still frame, so nothing plays before the motion setting is known", () => {
  const video = render(renderToStaticMarkup(<AuthShell title="Sign in">x</AuthShell>)).querySelector("video");
  expect(video?.getAttribute("poster")).toBe("/mini-clips/app/auth-poster.jpg");
  expect(video?.hasAttribute("src")).toBe(false);
  expect(video?.hasAttribute("autoplay")).toBe(false);
});
