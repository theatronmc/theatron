// The engine's layer order, as one `boundaries/dependencies` block. A module imports itself and
// lower layers only. Modules on one line of `ENGINE_LAYERS` are peers: they import lower layers
// and never each other. The decision and its reasons are in ARCHITECTURE.md, section Engine layering.
import boundaries from "eslint-plugin-boundaries";

const ARCHITECTURE = "ARCHITECTURE.md, section Engine layering";

/** From lowest to highest. The `application` layer sits above the last line and is not listed. */
export const ENGINE_LAYERS = [
  ["shared"],
  ["s3"],
  ["identity"],
  ["tenancy"],
  ["core"],
  ["authoring"],
  ["gateway"],
  ["intent"],
  ["permissions"],
  ["extension", "resource-pack", "community-policy", "store"],
];

const APPLICATION = "application";

/**
 * @param {string} root Engine source root, relative to the repository root.
 * @param {string} [project] The tsconfig that maps the `engine/` alias, relative to where ESLint runs.
 */
export function engineLayers(root = "apps/engine/src", project = "./tsconfig.lint.json") {
  const files = [`${root}/**/*.ts`];

  const elements = [
    { type: "shared", mode: "full", pattern: `${root}/shared/**` },
    ...ENGINE_LAYERS.flat()
      .filter((name) => name !== "shared")
      .map((name) => ({ type: name, mode: "full", pattern: `${root}/modules/${name}/**` })),
    // The composition root (`bootstrap.ts`, the module registry, the entity list, the worker
    // providers), the process entry points and the Community application: everything outside
    // `shared` and `modules`.
    { type: APPLICATION, mode: "full", pattern: [`${root}/community/**`, `${root}/*.ts`] },
  ];

  const direction = {
    default: "disallow",
    message: `{{ from.type }} code ({{ from.path }}) may not import {{ to.type }} code ({{ to.path }}): {{ to.type }} is above it in the engine layer order. Give the lower module a port that the higher one implements, or publish an event the higher one handles; code that assembles modules belongs in the composition root next to \`bootstrap.ts\`. Never add an exception (${ARCHITECTURE}).`,
    rules: [
      { from: { type: APPLICATION }, allow: { to: { type: "*" } } },
      ...ENGINE_LAYERS.flatMap((layer, index) =>
        layer.map((name) => ({
          from: { type: name },
          allow: { to: { type: [name, ...ENGINE_LAYERS.slice(0, index).flat()] } },
        })),
      ),
    ],
  };

  return {
    files,
    plugins: { boundaries },
    settings: {
      "import/resolver": { typescript: { project } },
      "boundaries/include": files,
      "boundaries/elements": elements,
    },
    rules: {
      // A folder under the engine source that no element names is an error, never skipped: a new
      // module or folder has to be given a place in the layer order first.
      "boundaries/no-unknown": "error",
      "boundaries/no-unknown-files": "error",
      "boundaries/dependencies": ["error", direction],
    },
  };
}
