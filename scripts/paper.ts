import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { checkJar, paperInputs, plugins, root, target } from "./paper-inputs.ts";
import { packOrigin } from "./dev-packs.ts";

const data = join(plugins, "Theatron");
const build = resolve("apps/plugin/build/targets", target);
const modules = [
  "content",
  "ui",
  "conversation",
  "npc",
  "rules",
  "regions",
  "world",
  "flow",
  "quest",
  "hud",
  "gesture",
];

function verifyInputs() {
  const jars = new Set(["Theatron.jar"]);
  for (const input of paperInputs()) {
    checkJar(input);
    if (input.path !== join(root, "paper.jar")) jars.add(basename(input.path));
  }
  for (const name of readdirSync(plugins)) {
    if (/\.jar$/i.test(name) && !jars.has(name)) throw new Error("Unexpected local plugin " + name);
  }
  if (!existsSync(join(root, "eula.txt")) || !/^eula=true\s*$/m.test(readFileSync(join(root, "eula.txt"), "utf8"))) {
    throw new Error("Paper requires your own accepted eula.txt in .local/paper.");
  }
}

function create(path: string, value: string) {
  if (!existsSync(path)) writeFileSync(path, value + "\n", { mode: 0o600, flag: "wx" });
}

function configureListeners() {
  const dynmap = join(plugins, "dynmap/configuration.txt");
  const disabled = "disable-webserver: true\nwebserver-bindaddress: 127.0.0.1";
  mkdirSync(join(plugins, "dynmap"), { recursive: true });
  create(dynmap, disabled);
  if (readFileSync(dynmap, "utf8") !== disabled + "\n") {
    throw new Error("Restore the managed configuration with the Dynmap web server disabled.");
  }

  const file = join(root, "server.properties");
  const required = [
    "server-ip=127.0.0.1",
    "server-port=25579",
    "online-mode=false",
    "enable-rcon=false",
    "enable-query=false",
  ];
  const layers = [
    { block: "minecraft:bedrock", height: 1 },
    { block: "minecraft:dirt", height: 2 },
    { block: "minecraft:grass_block", height: 1 },
  ];
  const terrain = JSON.stringify({ biome: "minecraft:plains", layers });
  create(
    file,
    [
      ...required,
      "view-distance=3",
      "simulation-distance=3",
      "level-type=minecraft:flat",
      "generator-settings=" + terrain,
    ].join("\n"),
  );

  // Accept the flat key=value format written by Paper. Reject escapes in keys and line continuations.
  const lines = readFileSync(file, "utf8")
    .split(/\r\n?|\n/)
    .filter((line) => line && !line.startsWith("#"));
  const keys = new Set(lines.map((line) => line.split("=", 1)[0]));
  if (
    keys.size !== lines.length ||
    lines.some((line) => !/^[\w.-]+=/.test(line) || line.endsWith("\\")) ||
    !required.every((setting) => lines.includes(setting))
  ) {
    throw new Error("Restore the local server.properties with loopback, query and RCON settings unchanged.");
  }
}

function install() {
  const trust = readFileSync(".local/trust/config.yml", "utf8");
  const marker = join(root, ".theatron-dev");
  if (!existsSync(marker)) {
    const reserved = [
      data,
      join(plugins, "Theatron.jar"),
      join(plugins, "dynmap/configuration.txt"),
      join(root, "server.properties"),
      join(root, "world"),
    ];
    if (reserved.some((path) => existsSync(path)))
      throw new Error("Use a fresh .local/paper directory for development.");
    create(marker, target);
  }
  mkdirSync(join(data, "modules"), { recursive: true });
  mkdirSync(join(data, "extensions/local"), { recursive: true });
  configureListeners();
  create(join(data, "config.yml"), trust + "local-development: true");
  copyFileSync(join(build, "libs/theatron-plugin-" + target + ".jar"), join(plugins, "Theatron.jar"));
  for (const id of modules) {
    copyFileSync(
      join(build, "libs/modules/theatron-" + id + "-" + target + ".jar"),
      join(data, "modules/theatron-" + id + ".jar"),
    );
  }
  copyFileSync(
    join(build, "projects/extensions/example/libs/theatron-example-" + target + ".jar"),
    join(data, "extensions/local/welcome.jar"),
  );
}

verifyInputs();
install();
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java";
const paper = Bun.spawn(
  [
    java,
    "-Djava.net.preferIPv4Stack=true",
    "-Dtheatron.packOrigin=" + packOrigin,
    "-Xms512M",
    "-Xmx1536M",
    "-jar",
    "paper.jar",
    "--host",
    "127.0.0.1",
    "--port",
    "25579",
    "--nogui",
  ],
  {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: root, LANG: "en_US.UTF-8" },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  },
);
process.exitCode = await paper.exited;
