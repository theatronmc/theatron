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
- **Module:** an engine backend unit, a folder with a public entry. **[planned]** The engine folders
  are `*_MODULE` today and move to kebab-case folders under `modules/`.
- **Feature:** a Studio unit, a folder under `features/` with a public entry.
- **Layer:** a position in an ordered list. A layer imports itself and lower layers only.
- **Alias:** a path alias that names a source root, such as `@/` in the Studio. Imports use aliases,
  not paths relative to the importing file.

## Import graph

- **[lint]** In the Studio, cross-folder imports use the `@/` alias. A `../` import is refused. A
  `./` import of a file in the same folder is allowed. **[planned]** The same for the engine.
- **[lint]** Import cycles are refused in the engine, the Studio, `packages` and `scripts`.
- **[lint]** The Studio declares an ordered layer list (the table below). An import from a lower
  layer to a higher one is refused. **[planned]** The engine layer list. Fix an upward import with a
  port owned by the lower layer, or with an event. Never add an exception.
- **[lint]** In the Studio, another feature is reachable only through its public entry. Imports
  inside a feature reach the files directly. **[planned]** The same for engine modules.
- **[lint]** Use `import type` for type-only imports. The cycle and layer rules treat a value
  import as a runtime edge.
- `shared` is the bottom of the graph. It imports no module or feature. **[lint]** Enforced in the
  Studio, **[planned]** in the engine.
- Add a symbol to a public entry only when a second module needs it. Never export a repository.

### Engine layer order

**[planned]** Provisional, finalised when the module rename lands. No tool enforces it yet.

From lowest to highest, as read from today's imports:

1. `shared`, s3
2. identity
3. tenancy
4. core
5. authoring
6. gateway
7. intent
8. permissions
9. extension, resource-pack, community-policy, store

Two pairs break this order today and are fixed with the rename: authoring ↔ core and
identity ↔ tenancy.

The composition root (`bootstrap.ts`, the module registry) may import any module. Nothing else
may.

## Backend rules

**[planned]** No tool enforces these yet. They apply to the engine and to scripts that touch data.

- Services get no raw data access. A `*.service.ts` file and anything under a
  `services/` folder may not build a query (`createQueryBuilder`, `query`), call `find`, `save`
  or similar on a raw handle (`manager`, `queryRunner`, `dataSource`), build a repository in
  place, or import `DataSource` or `Repository`. Every query lives in a repository method with a
  name. A service that needs a transaction calls a repository method that opens it.
- `process.env` is read only in the config module and in process entry points
  (`main.ts`, bootstrap, setup and migrate scripts, CLIs). Everything else reads configuration
  through the config module. New variables go into its schema and into `.env.example`.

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
- **[planned]** `sonarjs` recommended, with cognitive complexity limited to 30.
- **[planned]** `max-lines-per-function` of 300, everywhere.
- **[lint]** Unused disable comments are reported.
- **[check]** Prettier formats every file. `format:check` runs over the repository in CI.
- **[check]** knip reports dead files, exports and dependencies. Remove them, except a public API
  export: it carries a `@public` tag, and removing it is a breaking change.
- **[check]** gitleaks scans every staged diff, and CI scans the commits of a change. The hook's
  env guard refuses any staged `.env*` file except `.env.example`.
- **[check]** Every test file is reached by a suite or by the `gate`.
- **[planned]** The config schema and `.env.example` list the same variables.
- **[planned]** Duplicate code is reported. Reuse a helper instead of copying it.
- **[planned]** `noUncheckedIndexedAccess`. Until it is on, write index access as if it were: handle
  `undefined`.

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
- **[planned]** Delete commented-out code. A lint rule will refuse it.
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

- `bun run check` runs the three repository checks: design tokens, test wiring and message parity.
  Each is a command line script in `scripts/checks/` that takes the folders and allowlists it reads
  as arguments, so it can run on any tree. An allowlist entry carries a
  reason, and an entry that no longer matches anything is an error.
- CI repeats the quick checks over the whole repository, so skipping the hook (`--no-verify`)
  gains nothing.
- `bun install` turns the hook on. The gate needs `COMMUNITY_TEST_SERVER`, a loopback PostgreSQL URL.
- A step that goes over budget in the hook moves to the gate.
- A correction made twice becomes a check. When you correct the same mistake a second time, add a
  lint rule or a check script, not another paragraph here.
