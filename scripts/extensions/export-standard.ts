import { extensionStandardSchema } from "../../packages/shared-types/src/extensions/standard-schema";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(
  new URL("../../packages/shared-types/src/extensions/standard-v1.schema.json", import.meta.url),
);
const bytes = `${JSON.stringify(extensionStandardSchema, null, 2)}\n`;
if (process.argv.includes("--check")) {
  // A Windows checkout may carry CRLF for this file; the JSON, not its line endings, is what can be stale.
  if ((await Bun.file(path).text()).replaceAll("\r\n", "\n") !== bytes)
    throw new Error("Extension standard JSON is stale; run bun scripts/extensions/export-standard.ts");
  const sdkSchema = new URL(
    "../../apps/extension-sdk/packages/shared-types/src/extensions/standard-v1.schema.json",
    import.meta.url,
  );
  if ((await Bun.file(sdkSchema).text()).replaceAll("\r\n", "\n") !== bytes) {
    throw new Error(
      "Pinned public SDK schema differs from the engine schema. Update the SDK and its submodule pin together.",
    );
  }
} else await Bun.write(path, bytes);
