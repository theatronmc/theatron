# Coding standards

Read this once before you write code here. Lint and the check scripts enforce most of it, so the
text below only explains the rules that need judgment and names the ones a tool enforces.

- **[lint]** means `bun run lint` enforces the rule. Lint is the source of truth, and this text
  gives the reason.
- **[check]** means a check script, the hook or CI enforces the rule.
- **[planned]** means no tool enforces the rule yet. Follow it anyway.
- Every rule is an error. Lint runs with `--max-warnings 0`. There are no baselines and no list
  of known violations. A new violation fails the commit.
- Messages from Theatron's own rules name the fix. The messages of stock rules (`no-console`,
  `no-unused-vars`, `import-x/no-cycle`) are ESLint's own, and the rule's section below gives the reason.
  Repair the cause. Do not silence the rule.

Scope: every TypeScript file in the engine (`apps/engine`), the Studio
(`apps/community-panel/studio`), `packages` and `scripts`. Java and Kotlin are out of scope.

## Vocabulary

- **Public entry:** the only file another module or feature may import. It is `index.ts` for an
  engine module and `public.ts` for a Studio feature.
- **Module:** an engine backend unit, a folder with a public entry. Engine modules are kebab-case
  folders under `apps/engine/src/modules/`, for example `modules/authoring`.
- **Feature:** a Studio unit, a folder under `features/` with a public entry.
- **Layer:** a position in an ordered list. A layer imports itself and lower layers only.
- **Alias:** a path alias that names a source root: `@/` in the Studio, `engine/` for
  `apps/engine/src` in the engine and its tests. A file in another folder is imported through an
  alias, not through a path relative to the importing file.

## Import graph

- **[lint]** In the Studio, cross-folder imports use the `@/` alias. In the engine and its tests,
  they use the `engine/` alias, and `repo/` (the repository root) for a file outside
  `apps/engine/src`. A `../` import is refused in both, so a relative import never goes up. A `./`
  import of a file in the same folder or in a folder below it is allowed, in both.
- **[lint]** Import cycles are refused in the engine, the Studio, `packages` and `scripts`.
- **[lint]** The Studio declares an ordered layer list (the table below), and so does the engine
  (the next section). An import from a lower layer to a higher one is refused. Fix an upward import
  with a port owned by the lower layer, or with an event. Never add an exception.
- **[lint]** In the Studio, another feature is reachable only through its public entry. Imports
  inside a feature reach the files directly.
- **[lint]** In the engine, another module is reachable only through its public entry:
  `import { TenantContextService } from "engine/modules/tenancy"`. A deep import into another
  module is refused, in the source and the scripts alike. An engine test (`apps/engine/test/` or a
  `*.test.ts` file) may import any file of a module, because it tests the internals. Imports inside
  a module reach the files directly. If the symbol you need is missing from the entry and code
  outside the tests uses it, export it there.
- **[lint]** Use `import type` for type-only imports. The cycle and layer rules treat a value
  import as a runtime edge.
- **[lint]** `shared` is the bottom of the graph. It imports no module or feature, in the Studio
  and in the engine (the layer order enforces it in the engine). Code that assembles modules, such as the module registry, sits next to
  `bootstrap.ts`, not in `shared`.
- Add a symbol to a public entry only when a second module needs it.
- **[lint]** A module's public entry exports no repository: no re-export from a file under
  `database/repositories/` or named `*.repository.ts`. Expose a service method, or a port: an
  abstract class in `ports/` that the repository implements, bound with `useExisting` in the Nest
  module and exported from the entry. A port names what the caller does with the data, never who
  calls it, and its methods keep the signatures that carry the caller's transaction (an entity
  manager parameter stays a parameter). Code that runs outside the Nest container and needs an
  instance gets a builder, `xxxOn(dataSource)`, exported from the entry and written in the module's
  `standalone.ts`. The one exception is the base class `TenantScopedRepository`, the tenant seam
  that each module's own repositories extend. It holds the scoped generic queries (`find`, `save`,
  `update`, `delete` and the rest) that every subclass inherits, and the rule names it, so it may
  stay in `tenancy/context/` and be exported from the entry.
- **[lint]** A port declares its own method signatures. A file in `ports/` does not import a
  repository, so the port never depends on the type of what implements it. A type that the port and
  its implementation share is declared in the port file.
- Tag an export that is part of the public API with `/** @public */` on its statement. knip keeps
  it, and the tag is the record of what external consumers may depend on.

### Engine layer order

**[lint]** From lowest to highest. `ARCHITECTURE.md`, section Engine layering, gives the reason for
each place and the way to fix an upward import.

1. `shared`
2. `s3`
3. `identity`
4. `tenancy`
5. `core`
6. `authoring`
7. `gateway`
8. `intent`
9. `permissions`
10. `extension`, `resource-pack`, `community-policy`, `store`
11. the application: `community/` and the files directly under `apps/engine/src`

A module imports itself and lower layers only. The modules on line 10 are peers and do not import
each other. The application imports any module, and no module imports it.

**[lint]** Every folder under `apps/engine/src` has a place in this list. A file in a folder that
the list does not name, such as a new module, is an error, never skipped. Give the new module its
line here, in `ARCHITECTURE.md` and in `ENGINE_LAYERS` (`eslint/engine-layers.mjs`) in the same
commit.

The application layer imports any module through its public entry. The composition root is a
shorter, explicit list of files that may also import any file of a module: `bootstrap.ts`, the module
registry (`registered-modules.ts`), the wiring of ports (`module-ports.module.ts`), the ORM entity
list (`community/entities.ts`) and the resource-pack worker providers
(`resource-pack-worker.providers.ts`). The list is `COMPOSITION_ROOT` in
`eslint/rules/engine-public-entry.mjs`. Nothing else may, the rest of `community/` included.

## Backend rules

They apply to the engine.

- **[lint]** Only a repository touches the data. In the engine modules, `shared` and the Community
  application, every file that is not a repository (a service, controller, listener, guard, or
  anything else outside `database/`, `*repository.ts` and the Community database setup in
  `community/database.ts` and `community/orm.ts`) may not build a query (`createQueryBuilder`),
  take a repository from a handle (`getRepository`), run a raw query (`query`), call `find`, `save`,
  `update`, `delete`, `transaction` or similar on a raw handle (`EntityManager`, `DataSource`,
  `QueryRunner`, alone or in a union such as `EntityManager | undefined`), inject `DataSource`,
  `Repository` or `EntityManager`, or build a `DataSource` in place. Every query lives in a
  repository method with a name. A service that needs a new transaction and holds none injects the
  shared `Transactions` helper. A transaction handle that a caller passes in (`manager: EntityManager`) may be handed on
  to repository methods, and nothing more.
- **[lint]** Outside a repository, a call of a method that the repository inherits from TypeORM's
  `Repository` or from `TenantScopedRepository` (`save`, `update`, `delete`, `softDelete`, `find` and
  the rest) is refused. Add a method with a name to the repository, one that says what the caller
  wants, and call it. A repository is built by hand (`new XRepository(...)`) only in the module's
  `standalone.ts` (and `community/standalone.ts`), which holds the `xxxOn(dataSource)` builders for
  code outside the container. Elsewhere the container provides it.
- **[lint]** `shared` holds a data handle in two named files only, `shared/advisory-lock.ts` (advisory
  lock statements) and `shared/transactions.ts` (the `Transactions` helper a service injects to run
  work in a transaction when it holds none). Another file needs its own entry in `REPOSITORY_FILES`
  in `eslint.config.mjs`, with its reason.
- **[lint]** `process.env` (and `Bun.env`, in any spelling: `process["env"]`, through `globalThis`,
  destructured, `import { env } from "node:process"`, `import.meta.env`) is read only in the config module,
  `apps/engine/src/shared/environment/`, in the process entry points (`community/main.ts`,
  `community/setup.ts`, `community/trust-setup.ts`, `community/resource-pack-worker.ts` and
  `dev-flow.ts`), and in the engine tests, which set the environment of the process under test.
  Everything else calls an accessor of the config module. An accessor reads the variable when it
  is called, keeps the default and checks the range of a number, so a bad value fails with a
  message that names the variable. `shared` sits at the bottom of the layer order, so every module
  can reach it. New variables get an accessor there and a line in `.env.example`. One variable has
  one accessor, and no accessor hands out the whole environment.

## Studio rules

Layout of `studio/src`:

```
app/          routes only
components/   shared UI, grouped by area; ui/ is the one door to primitives
api/ config/ hooks/ i18n/ lib/ types/    shared code
features/<name>/    api/ components/ hooks/ stores/ types/ utils/ public.ts
```

- **[lint]** `app/` holds route files only: `page`, `layout`, `loading`, `error`, `global-error`,
  `not-found`, `template`, `default`, route handlers (`route`), the metadata files (`opengraph-image`,
  `icon`, `robots`, `sitemap`, `manifest` and the like), and route-private folders. A page
  composes features and holds no logic. `middleware.ts` sits at the source root.
- **[lint]** A route-private folder (a folder starting with `_`, for example `_components/`) is
  used only by its route and the routes below it. Code that two routes use moves to a feature.
- **[lint]** A feature has fixed subfolders and no loose root files except `public.ts`. The list
  is `api`, `components`, `hooks`, `stores`, `types`, `utils`, plus `domain`, `codec`, `data` and
  `session` where the feature owns that layer, and `ports` where the feature declares the ports
  that a higher layer implements. Create only the folders the feature needs. The list may grow,
  but only by amending it here.
- **[lint]** No barrel files. There is no `index.ts` that re-exports, and no re-export shim. Two
  seams are not barrels: a feature's `public.ts`, which exports only what other features need,
  and a `components/ui` wrapper that re-exports one primitive.
- **[lint]** File and folder names are kebab-case. Next route folders (`(group)`, `[param]`,
  `@slot`, `_private`), middle extensions (`*.test.tsx`) and `.well-known` are allowed.
- **[lint]** A view may not import `useQuery`, `useMutation` or their infinite, suspense and
  `useQueries` variants. A view is any file in a `components/` folder or in `app/`, tests
  and `components/ui` excepted. Put the query in the feature's `api/`, and add a hook in its `hooks/` built on the
  query options.
- **[lint]** UI primitives come only through `components/ui`. Screens never import
  `@apeyron-engineering/shared-components` directly, except its motion primitives.
- **[lint]** `process.env` is read only in `config/env.ts`.
- **[lint]** The `react-hooks` rules (`rules-of-hooks`, `exhaustive-deps`), the `@next/next`,
  `jsx-a11y` and `@tanstack/query` rule sets are errors. Notes on each:
  - `react-hooks` is those two rules only; the React Compiler rules are not used.
  - `@next/next` is the recommended and core-web-vitals presets, without `no-html-link-for-pages`,
    which reads a `pages/` folder.
  - `jsx-a11y` is the recommended preset, `no-autofocus` included. A dialog or an inline editor that
    puts the cursor in its field when the user opens it uses `focusOnMount` (`lib/focus-on-mount.ts`)
    as the field's `ref`. A `label` may wrap `Input`, `Textarea` or `StoryTextField`. A focusable
    surface that takes the keyboard itself has `role="application"` and an accessible name, and may
    take `onKeyDown`.
  - `@tanstack/query` is the recommended preset. A query key may leave out the engine client
    (`api`, `request`); it holds every other value the query function uses.
  - `<img>` is refused by `@next/next/no-img-element`. Images the optimizer must not touch (a
    blob or data URL, an address that needs the session, pixel art) use `RawImage`
    (`components/ui/raw-image.tsx`).

Direction between layers **[lint]**:

| From                                               | May import                                  |
| -------------------------------------------------- | ------------------------------------------- |
| shared (everything outside `features/` and `app/`) | shared                                      |
| `features/authoring-kernel`                        | shared                                      |
| `features/studio-*`                                | shared, its own feature, `authoring-kernel` |
| any other `features/<x>`                           | shared, its own feature                     |
| `app`                                              | everything, never another route's files     |

- `authoring-kernel` is the only feature other features may import. It imports no `studio-*`
  feature.
- `app` imports a feature, and `studio-*` features import the kernel, through `public.ts` only.
- A need that crosses features is met by composition in `app`, by moving the piece down to the
  shared layer, or, for Studio features, by moving it into the kernel.

Judgment rules (no tool enforces these):

- One client calls the engine. Keep a request and its query options together, and take query keys
  from `lib/query-keys.ts`.
- API errors reach the user through the one global handler. A call site handles an error itself
  only by opting out of it.
- Studio code follows the design tokens. **[check]** A script refuses raw colors outside an
  allowlist of data colors.
- **[check]** English and Italian message files have the same keys, and no key is unused.

## Quality rules

- **[lint]** Base rules: no `any`, no floating promises, no unused variables, no unnecessary
  type assertions (`as` that changes nothing), `eqeqeq`, and `no-console` (CLIs and scripts are
  exempt).
- **[lint]** `sonarjs` recommended, with cognitive complexity limited to 30, in the engine, the Studio,
  `packages` and `scripts`. Four rules are left out. `todo-tag` and `fixme-tag` duplicate
  `theatron/todo-reference`, which also checks the issue reference. `null-dereference` and
  `argument-type` duplicate what `tsc` already refuses under `strict` and `noUncheckedIndexedAccess`
  (a possibly-null access, an argument of the wrong type), and each needs a second type-aware
  analysis pass over the whole program. Measured on this repository, both report 0 problems.
- **[lint]** No non-null assertion (`value!`). Handle the missing case: return or skip early, fall
  back with `??`, or throw an error that names what is missing. Never replace it with `as`.
- **[lint]** React props are read-only (`sonarjs/prefer-read-only-props`). Type props as
  `Readonly<Props>`, or mark each field `readonly`.
- **[lint]** No nested conditional expression (`sonarjs/no-nested-conditional`). Extract the inner
  one into a named variable, a small function, an `if`/`else` chain, or a lookup object.
- **[lint]** No empty block (`no-empty`), and no block that holds only a comment
  (`quality/no-comment-only-block`, because `no-empty` accepts a comment). A block that swallows an
  error on purpose says so in code: a named helper that returns a fallback, or an explicit `return`.
  A comment does not count.
- **[lint]** `max-lines-per-function` of 300, in the same areas.
- **[lint]** Unused disable comments are reported.
- **[check]** Prettier formats every file. `format:check` runs over the repository in CI.
- **[check]** knip reports dead files, exports and dependencies. Remove them, except a public API
  export: it carries a `@public` tag, and removing it is a breaking change.
- **[check]** gitleaks scans every staged diff, and CI scans the commits of a change. The hook's
  env guard refuses any staged `.env*` file except `.env.example`.
- **[check]** Every test file is reached by a suite or by the `gate`.
- **[planned]** The config schema and `.env.example` list the same variables.
- **[check]** Copied code is refused. `bun run check:duplicates` runs jscpd, configured by
  `.jscpd.json`, over every TypeScript and TSX file, tests included, and fails when two blocks of
  at least 10 lines and 100 tokens match. The message names both places. Move the shared code into
  one function, component or module, import it from both places, and delete the copy. There is no
  baseline and no ignore list of known clones; only generated or fixture folders are skipped.
  Why 100 tokens and 10 lines: measured on this repository, 50 tokens and 5 lines reports 235
  clones, most of them the shape of a TypeORM column list or a props type; 80 and 8 reports 56;
  100 and 10 reports 28, each a block of a function or more that someone copied; 150 and 15
  reports 7 and misses real copies of helpers and validators. Tests are scanned with the same
  threshold: at 100 tokens one clone in 28 touched a test file, and it was a copied helper.
  Comments do not count (`weak` mode), so a copy cannot hide behind a different comment.
- **[check]** `noUncheckedIndexedAccess` is on in the shared TypeScript base, so `typecheck` types
  every array and record index as possibly `undefined`. Handle the missing case: skip or return
  early, fall back with `??`, or throw an error that names what is missing. Never silence it with
  `!` or `as`.

## Comments

The code says what it does. A comment says why, and only when the reason is not obvious.

A comment stays only if it is one of these:

- a legal or license header;
- a non-obvious behavior forced by something we cannot change (a dependency, a platform, a
  vendor, a protocol, a browser quirk);
- `// prettier-ignore`, or a lint suppression whose rule is faulty or style-only;
- a doc comment that defines a public contract, such as a public entry or a package API;
- a link to an issue, RFC or decision that explains a constraint the code cannot express.

Everything else goes. When you are unsure, delete the comment.

- Delete comments that restate the code, banners and labels.
- Delete history: "added in…", "renamed from…", "was X before". Git keeps it.
- **[lint]** Delete commented-out code. A lint rule refuses it in the engine, the Studio, `packages` and `scripts`.
- Delete stale or false comments.
- A comment that explains a surprise in our own code is not kept. Fix the code instead: rename,
  extract, introduce a type.
- **[lint]** `TODO` is allowed only with a reference, in the format below. `FIXME` and `XXX` are
  refused.
- Write comments in English.

The `comment-sicko` agent applies this policy to a list of files. It deletes comments and
reports the code that needs reshaping.

## Suppressions

The only allowed suppression is a disable comment with a reason that names a ticket:

```ts
// eslint-disable-next-line <rule> -- TODO(theatronmc/theatron#123)
```

- **[planned]** A disable comment needs a `-- ` reason, and the reason carries a
  `TODO(theatronmc/theatron#N)` reference to a GitHub issue. Today lint checks the reference only
  when the reason contains a `TODO`.
- **[lint]** A `TODO` outside a disable comment uses the same `TODO(theatronmc/theatron#N)` form.
- Do not suppress a rule that protects correctness or safety. Fix the code.
- The ticket is the exit. When it closes, the suppression goes with it.

## Checks

Three levels run the same rules at different cost.

| Level | Runs                                                        | Contents                                                                                       |
| ----- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Hook  | Every commit, on staged files, under 30 seconds             | env guard, gitleaks, Prettier, ESLint, fast repo checks, database-free unit tests next to them |
| Gate  | Locally, at the end of each piece of work and before a push | Format, lint, typecheck, knip, repo checks, every test suite, Studio build                     |
| CI    | Every push                                                  | Format, lint, typecheck, knip, repo checks, gitleaks, tests, builds                            |

- `bun run check` runs the four repository checks: design tokens, test wiring, message parity and
  duplicate code.
  Each is a command line script in `scripts/checks/` that takes the folders and allowlists it reads
  as arguments, so it can run on any tree. An allowlist entry carries a
  reason, and an entry that no longer matches anything is an error.
- CI repeats the quick checks over the whole repository, so skipping the hook (`--no-verify`)
  gains nothing.
- `bun install` turns the hook on. The gate needs `COMMUNITY_TEST_SERVER`, a loopback PostgreSQL URL.
- A step that goes over budget in the hook moves to the gate.
- A correction made twice becomes a check. When you correct the same mistake a second time, add a
  lint rule or a check script, not another paragraph here.
