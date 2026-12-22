# Agent guide

Theatron is a visual workspace for building NPCs, quests, shops, items, Flows and world rules for
Minecraft servers, and publishing them through a Paper plugin. This repository is the open
Community code.

- `apps/engine`: the API (Bun, PostgreSQL).
- `apps/community-panel/studio`: Studio, the editor (Next.js).
- `apps/plugin`: the Paper plugin (Java, Kotlin).
- `packages`: shared TypeScript packages. `scripts`: dev tools and repository checks.

Read [README.md](README.md) and [ARCHITECTURE.md](ARCHITECTURE.md) for the overview and
[CONTRIBUTING.md](CONTRIBUTING.md) for the walkthroughs.

## Read first

Read [CODING_STANDARDS.md](CODING_STANDARDS.md) before you write code. Lint enforces what it marks
**[lint]**, and a script enforces what it marks **[check]**. **[planned]** rules are not enforced
yet. Follow them anyway.

## Commands

- Setup: `bun install` (it also turns on the pre-commit hook). Dev: `bun run dev`, stop with
  `bun run dev:stop`.
- Format: `bun run format`, check with `bun run format:check`.
- Lint: `bun run lint`. Types: `bun run typecheck`. Dead code: `bun run knip`.
- Repository checks: `bun run check` (design tokens, test wiring, message parity, duplicate code).
- Tests: `bun run test:scripts`, `bun run test:packages`, `bun run --cwd apps/community-panel test`,
  and for the engine `cd apps/engine && bun --no-env-file test --timeout 60000 ./test`.
  Engine tests need PostgreSQL.
- Paper plugin tests: `bun run test:paper` (JDK 21).
- Everything: `COMMUNITY_TEST_SERVER=postgres://postgres:postgres@127.0.0.1:5432/postgres bun run gate`.

## Three check levels

1. Hook: runs on every commit, on staged files. `bun install` installs it.
2. Gate: run `bun run gate` before every push.
3. CI: repeats the quick checks over the whole repository, so `--no-verify` gains nothing.

Do not silence a rule. Messages from Theatron's own rules name the fix; for the stock ESLint rules,
the rule's section in CODING_STANDARDS.md gives the reason. A correction made twice becomes a check:
add a lint rule or a check script, not another paragraph.

## Public repository

- Commit no secrets, keys or `.env` files. Only `.env.example` is tracked.
- Use synthetic data in tests, fixtures and docs: `example.test` addresses, made-up names.
- Reference only public things. Link GitHub issues as `TODO(theatronmc/theatron#N)`.
- Write comments only as CODING_STANDARDS.md allows. The `comment-sicko` agent in
  `.claude/agents` cleans a list of files.
