import { parseProviderManifest } from "@apeyron-engineering/shared-types";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import yaml from "js-yaml";
import { executable } from "./executable.ts";

export const target = "paper-1.21.4";
export const root = resolve(import.meta.dir, "../.local/paper");
export const plugins = join(root, "plugins");

interface Input {
  path: string;
  sha256: string;
  url: string;
}

const manual = new Map([
  ["Dynmap", "https://dynmap.us/builds/dynmap/Dynmap-3.8-spigot.jar"],
  ["Citizens", "https://ci.citizensnpcs.co/job/Citizens2/3760/artifact/dist/target/Citizens-2.0.37-b3760.jar"],
]);

export function paperInputs(): Input[] {
  const matrix = JSON.parse(readFileSync("apps/plugin/targets.json", "utf8"));
  const lane = matrix.targets.find((item: { name: string }) => item.name === target);
  const manifest = "apps/plugin/dependencies.yml";
  const pins = yaml.load(readFileSync(manifest, "utf8")) as { dependencies: Record<string, { source: string }[]> };
  const providers = parseProviderManifest(pins, manifest)[lane.minecraftVersion];
  if (!providers) throw new Error("Missing providers for Minecraft " + lane.minecraftVersion);
  const inputs = providers.map(({ name, sha256 }, index) => {
    if (!/^[\w-]+$/.test(name)) throw new Error("Invalid provider name");
    const source = pins.dependencies[lane.minecraftVersion]?.[index]?.source;
    const url = source === "manual" ? manual.get(name) : source;
    if (!url || !url.startsWith("https://")) throw new Error("Missing HTTPS source for " + name);
    return { path: join(plugins, name + ".jar"), sha256, url };
  });
  const sha256 = lane.paperServerSha256;
  const file = "paper-" + lane.minecraftVersion + "-" + lane.paperBuild + ".jar";
  return [
    { path: join(root, "paper.jar"), sha256, url: "https://fill-data.papermc.io/v1/objects/" + sha256 + "/" + file },
    ...inputs,
  ];
}

export function checkJar(input: Input, file = input.path) {
  if (!existsSync(file) || createHash("sha256").update(readFileSync(file)).digest("hex") !== input.sha256) {
    throw new Error("Missing or unexpected JAR at " + input.path + ". Check the pins in CONTRIBUTING.md.");
  }
}

function download(input: Input) {
  if (existsSync(input.path)) return checkJar(input);
  const parent = dirname(input.path);
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, ".download-"));
  try {
    const file = join(temp, "download");
    console.log("Fetching", input.url);
    execFileSync(
      executable("curl"),
      [
        "-q",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--fail",
        "--location",
        "--max-time",
        "180",
        "--max-filesize",
        "104857600",
        "--retry",
        "1",
        "--user-agent",
        "Theatron-Dev/1.0 (https://github.com/theatronmc/theatron)",
        "--output",
        file,
        input.url,
      ],
      { stdio: "inherit" },
    );
    checkJar(input, file);
    linkSync(file, input.path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (!existsSync(".local/trust/config.yml")) throw new Error("Start bun run dev:packs first.");
  for (const input of paperInputs()) download(input);
  console.log("Verified Paper and provider files. Supply your own eula.txt before starting Paper.");
}
