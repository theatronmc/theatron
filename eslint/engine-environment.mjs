// The selectors that refuse a read of the process environment. Every way to reach `process.env` or
// `Bun.env` is listed: the dot and bracket forms, the same through `globalThis` or `global`, a
// destructuring, a named import of `env` from `node:process`, and `import.meta.env`.
const RUNTIMES = "(process|Bun)";
const GLOBALS = "(globalThis|global)";

// A member access of the name `env`, dotted or bracketed, on `base` (an esquery path to the object).
const envOn = (base, extra = "") => [
  `MemberExpression${extra}[computed=false][property.name='env']${base}`,
  `MemberExpression${extra}[computed=true][property.value='env']${base}`,
];

// The ways to name the runtime object: `process`, `globalThis.process`, `globalThis["process"]`.
const direct = `[object.name=/^${RUNTIMES}$/]`;
const throughGlobal = [
  `[object.type='MemberExpression'][object.computed=false][object.object.name=/^${GLOBALS}$/][object.property.name=/^${RUNTIMES}$/]`,
  `[object.type='MemberExpression'][object.computed=true][object.object.name=/^${GLOBALS}$/][object.property.value=/^${RUNTIMES}$/]`,
];

// `const { env } = <runtime>` and `({ env } = <runtime>)`, with `env` written as a name or a string.
const envKey = ["Property[key.name='env']", "Property[key.value='env']"];
const destructuring = ["VariableDeclarator", "AssignmentExpression"].flatMap((parent) => {
  const source = parent === "VariableDeclarator" ? "init" : "right";
  return [
    ...envKey.map((key) => `${parent}[${source}.name=/^${RUNTIMES}$/] > ObjectPattern > ${key}`),
    ...envKey.map(
      (key) =>
        `${parent}[${source}.type='MemberExpression'][${source}.object.name=/^${GLOBALS}$/][${source}.property.name=/^${RUNTIMES}$/] > ObjectPattern > ${key}`,
    ),
    // `const { process: { env } } = globalThis`
    ...envKey.map(
      (key) =>
        `${parent}[${source}.name=/^${GLOBALS}$/] > ObjectPattern > Property[key.name=/^${RUNTIMES}$/] > ObjectPattern > ${key}`,
    ),
  ];
});

const importedEnv = [
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.name='env']",
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportNamespaceSpecifier",
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportDefaultSpecifier[local.name!='process']",
];

const metaEnv = [
  "MemberExpression[computed=false][property.name='env'][object.type='MetaProperty']",
  "MemberExpression[computed=true][property.value='env'][object.type='MetaProperty']",
];

export const PROCESS_ENV_MESSAGE =
  "Read the setting through the config module: add an accessor in `apps/engine/src/shared/environment/` and import it. `process.env` is read only there and in process entry points (CODING_STANDARDS.md, section Backend rules).";

/** `no-restricted-syntax` entries for a file that may not read the environment. */
export const PROCESS_ENV_SELECTORS = [
  ...envOn(direct),
  ...throughGlobal.flatMap((base) => envOn(base)),
  ...destructuring,
  ...importedEnv,
  ...metaEnv,
].map((selector) => ({ selector, message: PROCESS_ENV_MESSAGE }));
