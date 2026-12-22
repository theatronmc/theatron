/** Receivers of a query call that name the handle, whatever the variable is called. */
const HANDLE_TYPES = new Set(["EntityManager", "DataSource", "QueryRunner", "Repository", "TreeRepository"]);

/** Calls that build a query or reach a repository, on any receiver. */
const BUILDING_CALLS = new Set(["createQueryBuilder", "getRepository", "getTreeRepository", "getCustomRepository"]);

/** Calls that run a query, refused only when the receiver is a raw handle. */
const RUNNING_CALLS = new Set([
  "query",
  "find",
  "findBy",
  "findOne",
  "findOneBy",
  "findOneOrFail",
  "findOneByOrFail",
  "findByIds",
  "preload",
  "findAndCount",
  "findAndCountBy",
  "count",
  "countBy",
  "exists",
  "existsBy",
  "sum",
  "average",
  "minimum",
  "maximum",
  "save",
  "insert",
  "update",
  "upsert",
  "delete",
  "remove",
  "softDelete",
  "softRemove",
  "recover",
  "restore",
  "increment",
  "decrement",
  "clear",
  "transaction",
  "createQueryRunner",
]);

/** Where a repository method that a service must not call is declared: TypeORM and the tenant seam. */
const GENERIC_METHOD_FILE = /(\/node_modules\/typeorm\/|\/tenant-scoped-repository\.ts$)/;

/** A builder file is the one place that may construct a repository for code outside the container. */
const BUILDER_FILE = /(^|\/)standalone\.ts$/;

const INJECTED_TYPES = new Set(["DataSource", "Repository", "TreeRepository", "QueryRunner", "EntityManager"]);
const INJECT_DECORATORS = new Set(["InjectRepository", "InjectDataSource", "InjectEntityManager"]);

/** @type {import("eslint").Rule.RuleModule} */
export const engineNoRawDataAccess = {
  meta: {
    type: "problem",
    docs: {
      description: "Refuse query building and raw data handles outside a repository.",
    },
    schema: [],
    messages: {
      inherited:
        "`{{method}}()` is a generic method that the repository inherits, so the query it runs has no name. Add a method with a name to the repository, one that says what the caller wants, and call that (CODING_STANDARDS.md, section Backend rules).",
      construction:
        "`new {{name}}(...)` builds a repository by hand. Take it from the container, or, for code that runs outside the container, from the `xxxOn(dataSource)` builder in the module's `standalone.ts` (CODING_STANDARDS.md, section Backend rules).",
      raw: "{{what}} is raw data access, and only a repository does that. Put the query in a repository method with a name and call it. A transaction handle (`EntityManager`) may be passed through to repository methods, never queried here; a service that needs a new transaction injects the shared `Transactions` helper (CODING_STANDARDS.md, section Backend rules).",
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const checker = services?.program?.getTypeChecker();

    const report = (node, what) => context.report({ node, messageId: "raw", data: { what } });
    /** The names of the types `node` can have, a union taken apart and `null`/`undefined` left out. */
    const typeNamesOf = (node) => {
      if (!checker) return [];
      const type = checker.getNonNullableType(checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node)));
      return (type.isUnion() ? type.types : [type]).map((part) => (part.aliasSymbol ?? part.getSymbol())?.getName());
    };
    /** The handle type that `node` can be, if any of its types is one. */
    const handleTypeOf = (node) => typeNamesOf(node).find((name) => HANDLE_TYPES.has(name ?? ""));
    /** Whether the method `property` names is declared in TypeORM or in the tenant seam's base class. */
    const isInherited = (property) => {
      if (!checker) return false;
      const symbol = checker.getSymbolAtLocation(services.esTreeNodeToTSNodeMap.get(property));
      return (symbol?.declarations ?? []).some((declaration) =>
        GENERIC_METHOD_FILE.test(declaration.getSourceFile().fileName),
      );
    };
    const isBuilderFile = BUILDER_FILE.test(context.filename);
    const injectedType = (parameter) => {
      const annotation = (parameter.type === "TSParameterProperty" ? parameter.parameter : parameter).typeAnnotation;
      const reference = annotation?.typeAnnotation;
      return reference?.type === "TSTypeReference" && reference.typeName.type === "Identifier"
        ? reference.typeName.name
        : undefined;
    };

    return {
      "MethodDefinition[kind='constructor']"(node) {
        for (const parameter of node.value.params) {
          const name = injectedType(parameter);
          if (name !== undefined && INJECTED_TYPES.has(name)) report(parameter, `Injecting \`${name}\``);
        }
      },
      Decorator(node) {
        const callee = node.expression.type === "CallExpression" ? node.expression.callee : node.expression;
        if (callee.type === "Identifier" && INJECT_DECORATORS.has(callee.name)) report(node, `\`@${callee.name}\``);
      },
      NewExpression(node) {
        if (node.callee.type !== "Identifier") return;
        if (INJECTED_TYPES.has(node.callee.name)) {
          report(node, `Building \`${node.callee.name}\` in place`);
        } else if (/Repository$/.test(node.callee.name) && !isBuilderFile) {
          context.report({ node, messageId: "construction", data: { name: node.callee.name } });
        }
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return;
        const method = callee.property.name;
        if (BUILDING_CALLS.has(method)) {
          report(node, `\`${method}()\``);
        } else if (RUNNING_CALLS.has(method)) {
          const handle = handleTypeOf(callee.object);
          if (handle !== undefined) report(node, `\`${method}()\` on a ${handle}`);
          else if (isInherited(callee.property)) context.report({ node, messageId: "inherited", data: { method } });
        }
      },
    };
  },
};
