import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { VOCABULARY_ROOTS, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { italianTestMessages, testMessages } from "@/lib/test-messages";
import { incompatibleConnectionMessage } from "./incompatible-connection-message";

const page: FlowPageBody = {
  schemaVersion: 1,
  pageId: "page",
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [{ id: "reward", nodeType: "action.quest-reward-item", x: 0, y: 0, config: { label: "Prize" } }],
  edges: [],
};

function reasonsIn(locale: "en" | "it") {
  const messages = locale === "it" ? italianTestMessages : testMessages;
  const reasons = new Map<string, string>();
  function Probe() {
    const t = useTranslations("FlowCanvas");
    for (const rootKind of VOCABULARY_ROOTS) {
      const reason = { nodeId: "reward", nodeType: "action.quest-reward-item", rootId: "root", rootKind };
      reasons.set(
        rootKind,
        incompatibleConnectionMessage(page, reason, t, (_type, fallback) => fallback),
      );
    }
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="UTC" messages={messages}>
      <Probe />
    </NextIntlClientProvider>,
  );
  return reasons;
}

for (const locale of ["en", "it"] as const) {
  test(`every Root kind has a reason in ${locale} that names the node and no raw id`, () => {
    const reasons = reasonsIn(locale);
    expect(reasons.size).toBe(VOCABULARY_ROOTS.length);
    for (const [rootKind, text] of reasons) {
      expect(text).toContain("Prize");
      expect(text).not.toContain(rootKind);
      expect(text).not.toContain("action.");
    }
  });
}
