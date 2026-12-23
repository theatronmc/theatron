import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { testMessages } from "@/lib/test-messages";
import { PermissionProviderHeader } from "./permission-provider-panels";

const header = (enabled: boolean, draftChanges: number) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <PermissionProviderHeader
        enabled={enabled}
        connected
        busy={false}
        draftChanges={draftChanges}
        onEnable={() => undefined}
        onDisable={() => undefined}
      />
    </NextIntlClientProvider>,
  );

test("the draft badge shows only for pending edits with permissions enabled", () => {
  expect(header(true, 0)).not.toContain("permission-draft-chip");
  expect(header(false, 2)).not.toContain("permission-draft-chip");
  const dirty = header(true, 2);
  expect(dirty).toContain("permission-draft-chip");
  expect(dirty).toContain("Draft · 2 changes");
});
