// Checks the extension packages a release build exported (`exportReleaseExtensions`) with the
// TypeScript grammar the engine admits them by: Gradle binds the envelope to the jar, this also
// validates the manifest inside it, binds the envelope to that manifest, and refuses shared classes.
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { parseCanonicalExtensionJson, validateExtensionManifest, validateExtensionRelease } from "../../packages/shared-types/src/extensions";
import { PLUGIN_EXACT_TARGET_NAMES } from "../../packages/shared-types/src/plugin-targets";

const SHARED_RUNTIME = /^(kotlin\/|kotlinx\/|com\/apeyron\/theatron\/(api|extensions\/(sdk|standard|host|tooling))\/)/u;
const targets = process.argv.slice(2);
if (!targets.length) throw new Error("Pass exact built targets, e.g. paper-1.21.4 paper-26.2");

for (const target of targets) {
  if (!(PLUGIN_EXACT_TARGET_NAMES as readonly string[]).includes(target))
    throw new Error(`Unknown target ${target}; the lanes are ${PLUGIN_EXACT_TARGET_NAMES.join(", ")}`);
  const root = join(import.meta.dir, "../../apps/plugin/build/targets", target, "libs/extensions");
  const names = readFileSync(join(root, "EXTENSIONS"), "utf8").split("\n").filter(Boolean);
  if (!names.length) throw new Error(`${target} exported no extension packages`);
  for (const name of names) {
    const at = `${target}/${name}`;
    const folder = join(root, name);
    const jars = readdirSync(folder).filter((file) => file.endsWith(".jar"));
    if (jars.length !== 1) throw new Error(`${at}: expected one thin jar`);
    const bytes = readFileSync(join(folder, jars[0]!));
    const archive = unzipSync(bytes);
    const manifestBytes = archive["extension.json"];
    if (!manifestBytes) throw new Error(`${at}: missing extension.json`);
    const manifest = validateExtensionManifest(parseCanonicalExtensionJson(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes)));
    if (!manifest.valid) throw new Error(`${at}: ${JSON.stringify(manifest.diagnostics)}`);
    const release = JSON.parse(readFileSync(join(folder, "extension-release.json"), "utf8"));
    if (release.target !== target) throw new Error(`${at}: release targets ${release.target}`);
    const binding = validateExtensionRelease(release, manifest.value);
    if (!binding.valid) throw new Error(`${at}: ${JSON.stringify(binding.diagnostics)}`);
    if (release.artifactSha256 !== createHash("sha256").update(bytes).digest("hex")) throw new Error(`${at}: release does not bind its jar`);
    if (Object.keys(archive).some((entry) => SHARED_RUNTIME.test(entry))) throw new Error(`${at}: jar shadows shared runtime classes`);
    console.log(`${at}: manifest, release binding and thin jar pass`);
  }
}
