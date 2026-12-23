import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { ApiError } from "@/lib/api-transport";
import { testMessages } from "@/lib/test-messages";
import { flowBookSaveError, type FlowBookT } from "./flow-book-save-error";

function translator(): FlowBookT {
  let found: FlowBookT | undefined;
  function Probe() {
    found = useTranslations("FlowBook");
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={testMessages}>
      <Probe />
    </NextIntlClientProvider>,
  );
  if (!found) throw new Error("The translator was not captured.");
  return found;
}

function refusal(message: string) {
  const body = {
    statusCode: 422,
    error: { code: "flow-page.connection-incompatible", message, pageId: "page", edgeId: "edge" },
  };
  return new ApiError(422, message, body);
}

test("a save the engine refuses for an incompatible connection shows the engine's reason", () => {
  const t = translator();
  expect(flowBookSaveError(refusal("This connection cannot run there."), t)).toBe("This connection cannot run there.");
  expect(flowBookSaveError(refusal("Another wording of the same refusal."), t)).toBe(
    "Another wording of the same refusal.",
  );
});
