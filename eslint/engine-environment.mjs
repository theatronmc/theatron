const RUNTIMES = "(process|Bun)";
const GLOBALS = "(globalThis|global)";

const envOn = (base, extra = "") => [
  `MemberExpression${extra}[computed=false][property.name='env']${base}`,
  `MemberExpression${extra}[computed=true][property.value='env']${base}`,
];

const direct = `[object.name=/^${RUNTIMES}$/]`;
const throughGlobal = [
  `[object.type='MemberExpression'][object.computed=false][object.object.name=/^${GLOBALS}$/][object.property.name=/^${RUNTIMES}$/]`,
  `[object.type='MemberExpression'][object.computed=true][object.object.name=/^${GLOBALS}$/][object.property.value=/^${RUNTIMES}$/]`,
];

const envKey = ["Property[key.name='env']", "Property[key.value='env']"];
const destructuring = ["VariableDeclarator", "AssignmentExpression"].flatMap((parent) => {
  const source = parent === "VariableDeclarator" ? "init" : "right";
  return [
    ...envKey.map((key) => `${parent}[${source}.name=/^${RUNTIMES}$/] > ObjectPattern > ${key}`),
    ...envKey.map(
      (key) =>
        `${parent}[${source}.type='MemberExpression'][${source}.object.name=/^${GLOBALS}$/][${source}.property.name=/^${RUNTIMES}$/] > ObjectPattern > ${key}`,
    ),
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

export const PROCESS_ENV_SELECTORS = [
  ...envOn(direct),
  ...throughGlobal.flatMap((base) => envOn(base)),
  ...destructuring,
  ...importedEnv,
  ...metaEnv,
].map((selector) => ({ selector, message: PROCESS_ENV_MESSAGE }));
