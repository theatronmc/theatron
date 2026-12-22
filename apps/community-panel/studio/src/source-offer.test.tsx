import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "@/en.json";
import it from "@/it.json";

void mock.module("@/lib/auth", () => ({
  useAuth: () => ({
    status: "anonymous",
    user: undefined,
    tenants: [{ name: "Acme" }],
    login: async () => undefined,
  }),
}));
void mock.module("@/app/workspace/account/_components/reporting-settings", () => ({ ReportingSettings: () => null }));
void mock.module("@/components/ui/button", () => ({
  Button: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

const render = (node: React.ReactNode, locale: "en" | "it" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : it} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );

test("the account page offers the source code with a link that opens in a new tab", async () => {
  const { default: Account } = await import("@/app/workspace/account/page");
  const html = render(<Account />);
  expect(html).toContain("Open source license");
  expect(html).toContain("View source code");
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noreferrer"');
  expect(render(<Account />, "it")).toContain("Vedi il codice sorgente");
});

test("the sign-in page no longer shows the source code offer", async () => {
  const { default: Login } = await import("@/app/login/page");
  const html = render(<Login />);
  expect(html).toContain("Theatron Community");
  expect(html).not.toContain("View source code");
  expect(html).not.toContain("Open source license");
});
