import { writeFile } from "node:fs/promises";
import { buildGestureSourceBundle } from "./source-bundle.ts";

const [source, outputFlag, output, ...extra] = process.argv.slice(2);
if (!source || outputFlag !== "--out" || !output || extra.length) {
  process.stderr.write(
    "Usage: bun run gesture:bundle <source-directory> --out <bundle.zip>\n",
  );
  process.exitCode = 2;
} else {
  try {
    const archive = await buildGestureSourceBundle(source);
    await writeFile(output, archive, { flag: "wx" });
    process.stdout.write(
      `${JSON.stringify({ ok: true, sizeBytes: archive.length })}\n`,
    );
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, message: error instanceof Error ? error.message : "Bundle creation failed" })}\n`,
    );
    process.exitCode = 1;
  }
}
