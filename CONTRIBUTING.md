# Contributing to Theatron

Start with a change you can exercise locally. A small bug report with a
reproduction, a documentation fix or a focused pull request all help.

## Start a local workspace

Use Bun 1.4.2, Node.js 24 and a local Docker engine with Compose v2
on a Unix socket (macOS or Linux).
From the repository root run

```sh
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

Open [Studio](http://127.0.0.1:3391/login) and sign in as
`owner@example.test`. Read the generated password in `.local/owner`.
Keep the whole `.local` directory private. It contains keys tied to your
workspace. Restarting keeps the same owner, workspace and database volume.

The API listens on `127.0.0.1:3390` and PostgreSQL on `127.0.0.1:54329`.
Press Ctrl+C to stop the API and Studio, then `bun run dev:stop` to stop
PostgreSQL. Use sample data only. For the editor and API alone you can
skip the Minecraft setup.

## Recover the local owner

If you still have `.local/owner`, try that password first. To replace it,
stop Studio and the API with Ctrl+C. From the same checkout run
`bun run owner:recover`. This starts the database, clears the lockout for
`owner@example.test` and replaces `.local/owner` with a random password.
Restart the workspace and sign in again. Keep the trust and database
files intact. The command cannot recreate a missing database.

If interrupted, keep the private `.local/owner.next` file. Move it to a
safe location before retrying. It can contain the new password if recovery
finished before the file was renamed. Delete the leftover after signing in.

## Publish to a local Paper server

Install JDK 21 and point `JAVA_HOME` and your path at it in both terminals.
After the workspace exists, stop `bun run dev` with Ctrl+C. Start the API,
Studio and pack worker together in its place.

```sh
bun run dev:packs
```

This builds the compilers and generates a simple head nod for Talk.
Redis queues builds on port 16379. Object storage uses port 19000.
The API stores uploads privately. Anyone on this machine with a finished
pack URL can download it. Keep the volumes and `.local` together.

In a second terminal, from the repository root, run

```sh
bun run build:paper
bun run paper:fetch
```

The optional fetch command uses curl to download the seven pinned files
from their publishers into a dedicated `.local/paper` directory. It verifies
SHA-256 before installation and leaves existing files untouched. If a
download fails, retry the same command. If a local file fails verification,
move it aside before retrying.

Read the [Minecraft EULA](https://www.minecraft.net/eula). If you agree,
supply your own `.local/paper/eula.txt` containing `eula=true`. No command
creates that file for you. To skip the fetch command, supply these JARs
yourself in the same dedicated directory.

| Path under `.local/paper`        | Required file                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `paper.jar`                      | [Paper 1.21.4 build 232](https://fill.papermc.io/v3/projects/paper/versions/1.21.4/builds/232) |
| `plugins/Dynmap.jar`             | [Dynmap 3.8](https://dynmap.us/builds/dynmap/)                                                 |
| `plugins/packetevents.jar`       | packetevents 2.13.0                                                                            |
| `plugins/Citizens.jar`           | [Citizens 2.0.37-b3760](https://ci.citizensnpcs.co/job/Citizens2/3760/)                        |
| `plugins/FastAsyncWorldEdit.jar` | FastAsyncWorldEdit 2.15.4                                                                      |
| `plugins/WorldGuard.jar`         | WorldGuard 7.0.13                                                                              |
| `plugins/LuckPerms.jar`          | LuckPerms 5.5.53                                                                               |

Check [the server hash](apps/plugin/targets.json) and the 1.21.4 section
of [the provider manifest](apps/plugin/dependencies.yml). The other four URLs are listed
in that manifest. The launcher checks the exact bytes before
starting. Gradle, Paper and providers may download dependencies on first use.

Run `bun run paper` from the repository root. This command installs the
local modules and example extension on each start. The server uses offline
authentication on `127.0.0.1:25579`. Anyone on your computer can join.
Keep it on loopback and never forward the port. The launcher checks the
managed Dynmap and Paper listener settings on each start. If you changed
them, restore the original settings before restarting.

1. In Studio choose **Connect my server**, give it a name and click
   **Create and connect**. The plugin and trust file are already installed.
   Copy the command and run `theatron link <token>` in the Paper console.
   Keep the token private.
2. Once Studio shows the server online, type `stop` in the Paper console.
   Leave `dev:packs` running. In the same terminal that ran Paper, run
   `bun run paper:flow` followed by `bun run paper`. This selects the
   locally built gameplay, player, text and logic extensions for the linked
   server. Paper fetches them from the workspace on startup.
3. Open **Studio → Flow → Create the first page**. Use **Add node** twice
   to add **Player arrives** from the example extension and **Send message**
   from Actions. Set **Message** to `Welcome to local Theatron`.
   Drag **out** on Player arrives to **Run** on Send message. Click
   **Save page**, open **Publish**, review the changes and select
   **Publish without a message**. Wait for the server to apply the update.
4. Optionally upload your own Java 1.21.4 ZIP with `pack.mcmeta` at its root
   under **Settings → Full resource pack**. This publishes immediately.
   Wait for delivery before joining.
5. Join `127.0.0.1:25579` with Minecraft Java 1.21.4, accept the pack and
   look for the greeting in chat.

Run `bun run paper:flow` once per linked server and after rebuilding these
extensions. Changed extension bytes require a new version. This starter
set covers the greeting. Other gameplay features can require more extensions.

To stop, type `stop` in the Paper console, press Ctrl+C in the first
terminal and run `bun run dev:stop`. Restart with `bun run dev:packs` and
`bun run paper`. Rebuild after changing plugin code.

## Build the engine and Studio

After installing dependencies, stop the development servers before building.
The build needs no account, database or API credentials.

```sh
bun run build
```

The build checks engine types, bundles the API and worker, then builds
Studio for an API at `http://localhost:3000`. Set `NEXT_PUBLIC_API_URL`
before building Studio to target a different local API. The build does
not start a server.

| To change                   | Start here                                                     | Check your change                              |
| --------------------------- | -------------------------------------------------------------- | ---------------------------------------------- |
| API, accounts or publishing | `apps/engine/src/community` and the module that owns the route | `bun run typecheck` and `bun run build:engine` |
| Studio views                | `apps/community-panel/studio/src/features`                     | `bun run build:studio`                         |
| Shared data shapes          | `packages/shared-types/src`                                    | `bun run build`                                |
| Paper runtime               | `apps/plugin`                                                  | Run the affected module’s Gradle tests         |
| Pack generation             | `apps/resource-pack-compiler`                                  | Run the compiler’s Gradle tests                |

For the Paper 1.21.4 distribution and pack compiler, use JDK 21 and
the included wrapper.

```sh
cd apps/plugin
./gradlew -Ptarget=paper-1.21.4 assemblePluginDistribution
cd ../resource-pack-compiler
../plugin/gradlew installDist
```

The SDK sources under `apps/extension-sdk` are a pinned build input.
Propose SDK changes in [extension-sdk](https://github.com/theatronmc/extension-sdk).

Run `bash scripts/verify-sdk.sh` to compare the staged snapshot with its
public release. The check fetches the tag and compares file names, modes
and contents. Normal local builds use the included sources directly.

To update the snapshot, check out the reviewed SDK tag in a separate
directory and confirm its commit. Replace the tracked snapshot with the
release’s `LICENSE`, `apps`, `packages` and `specs` trees, preserving file modes.
Update the tag and commit in the verification script, stage the changes
and run the check before testing Paper.

## Test the Paper contracts

From the repository root with JDK 21, run `bun run test:paper`. To test the
second target, switch to JDK 25 and run `PAPER_TARGET=paper-26.2 bun run test:paper`.
These commands check the kernel, extension host, module API and extension
artifacts without a running Minecraft server. They generate a disposable
test identity for signed envelopes. Leave the ignored JSON file untracked.
The local server walkthrough above uses 1.21.4.

## Source for a deployed build

Before building a shared installation, set `COMMUNITY_SOURCE_URL` to a
public HTTPS link to the exact source you are deploying, including local
changes. Use a commit permalink without credentials, query or fragment.
Studio embeds this link at build time on the login and account pages.
The local default points to the upstream repository. Check the link from
a signed-out browser before sharing the installation.

## Checks before you commit

`bun install` turns on a pre-commit hook (it sets `core.hooksPath` to `.githooks`). If you
installed with `--ignore-scripts`, run `git config core.hooksPath .githooks` once. On the files
you stage, the hook runs these in order and stops at the first failure:

1. an env guard that refuses any staged `.env` file except `.env.example`;
2. gitleaks on the staged changes;
3. Prettier;
4. ESLint with no warnings allowed;
5. the fast repository checks;
6. the database-free unit tests next to the staged files.

A typical commit takes a few seconds. Messages from Theatron's own rules say how to fix the problem; CODING_STANDARDS.md explains the rest. Skip the hook
only when you must, with `git commit --no-verify`; CI runs the same checks.

The hook needs [gitleaks](https://github.com/gitleaks/gitleaks#installing) on your path. Install it
with `brew install gitleaks` on macOS, or download a release for Linux. Secrets that are false
positives go in `.gitleaks.toml` with a reason, never a real credential.

Before you open a pull request, run the whole set locally.

```sh
COMMUNITY_TEST_SERVER=postgres://postgres:postgres@127.0.0.1:5432/postgres bun run gate
```

`bun run gate` runs the format check, lint, typecheck, `knip` (unused files, exports and
dependencies), the repository checks, the script tests, the package tests, the Studio unit tests,
the engine tests and the Studio build, in that order. It stops at the first failure and prints how long each step took. The engine tests
need a PostgreSQL server: set `COMMUNITY_TEST_SERVER` to a loopback URL whose user can create a
temporary database. The gate refuses to run without it.

## Before opening a pull request

Submit only work you can share under the [project license](LICENSE).
Keep separate [third-party notices](NOTICES.md) with their files.
Describe the user-visible problem, how to reproduce it, and how you
checked the fix. For a UI change include a screenshot with sample data.
For a permission change include a case where access must be denied.

Keep API calls outside view components. Keep database queries inside
repositories. If a change affects stored data, include an explicit
migration under `migrations/community` and explain the upgrade path.

Run `bun run format` before committing; CI checks it with `bun run format:check`.
To make `git blame` skip the formatting commit, run
`git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Use invented accounts and server names in examples. Omit keys, cookies,
database exports and player data from commits, screenshots and issues.

### Launcher discovery

The development script sets both origins. For a separate installation,
set `COMMUNITY_ENGINE_ORIGIN` to the public API origin used when provisioning
trust and `COMMUNITY_PANEL_ORIGIN` to Studio's public origin. Build Studio with
`NEXT_PUBLIC_API_URL` equal to the API origin. Both must serve the same
`/.well-known/theatron-instance` document without redirects. On a shared
origin, route this path directly to Core. Use HTTPS for both origins unless
both are loopback addresses. Leave the engine origin unset to disable discovery.

The instance ID follows the installation root across signing key rotations.
A new root creates a new identity. Only compatible, verified release builds
appear in discovery. An empty catalog is suitable for loopback development.

### Store address

`COMMUNITY_STORE_URL` is the address of the store this installation will buy
from. The engine reads it at startup and rejects a value that is not an origin
without a path, or that is not HTTPS in production. Unset or empty means no
store. When it is set, Studio's Store page reads the shelf from that address,
without an account: the engine asks only when someone opens the store, gives
each call eight seconds and does not retry. If the store cannot be reached,
Studio's Store page says so and the rest of Studio keeps working.

The Theatron store, `https://engine.theatronmc.com`, is the default,
listed in [`apps/engine/community.env.example`](apps/engine/community.env.example).
`bun run dev` applies it unless `COMMUNITY_STORE_URL` is defined in your shell:
a different address replaces it, and an empty value (`COMMUNITY_STORE_URL=`)
turns the store off. This repository builds no Community release image, so for
any other deployment set it in the engine's environment. What the store and an
installation exchange is defined by [the store contract](packages/store-contract).

To buy, a workspace administrator links the workspace from the Store page.
The engine starts the link with Studio's origin, the browser approves it on
the store's own page and returns to `/store/link/return` with a one-time
code, and the engine exchanges its verifier and that code, for the link it
started itself, for the store's credential. The credential is
sealed in the database with a key derived from the JWT private key, and
Studio never receives it. Replacing that key makes a saved link unreadable:
disconnect and link again. Disconnect revokes the credential at the store and
forgets it here, even when the store cannot be reached. The store never calls
the installation. A signed-out administrator returning from the approval
signs in first; the code waits in the tab's session storage meanwhile, so
the approval is lost only if the return is finished in another tab or the tab
is closed.

Once linked, an administrator buys from a product's details. The engine opens
a checkout session at the store with the credential, sending only product
references, the shelf's price and quantities, and Studio sends the browser to
the store's own checkout page, where the person signs in to the store, accepts
the withdrawal waiver and pays. No payment detail is ever entered in Studio.
The store returns the browser to `/store/checkout/return?session=<id>`, which
goes on to the workspace's purchase page; it reads the order from the store
through the engine, asking again while it is pending, and shows it paid only
once the store has the payment provider's confirmation. Members see prices but
cannot buy, and an unlinked workspace is offered Connect instead.

An administrator installs what the workspace bought. The engine reads the
signed manifest from the store, checks it and every file against the store's
published keys, and only then adds the item to the workspace's items. Installed
items keep working when the store is unreachable or the workspace is
disconnected; installing or updating needs the link. When the store publishes a
newer version of an installed item, Studio offers Update. Nothing updates by
itself: the administrator chooses each one, the new version passes the same
checks, and the installed version stays if they fail. An update is written
whole or not at all. A name the workspace gave the item is kept, and so is an
edit saved while the update runs. An item the workspace owns cannot be bought
again; the store refuses the second purchase too. When the store reports a
purchase refunded, the engine remembers it: the item gets no updates and is
never installed again, and a copy already installed stays. Studio offers Buy
again for it; buying it again brings its updates back. While a withdrawal from
a purchase is pending at the store, it is not a refund: the purchase still
stands and cannot be bought again, but nothing of it is installed or updated
until the store settles it, and Studio says the withdrawal is pending. Linking the workspace to another store
workspace keeps what the first one installed, without updates.

### Desktop sign-in

Launcher opens Studio in the system browser. Approve access only when you
initiated the request. The desktop app gets its own session after proving
it started the flow. Unused approvals expire after a minute or an API restart.

To run the browser check, set `COMMUNITY_TEST_SERVER` to a loopback PostgreSQL
URL with permission to create a temporary database. Install Chromium with
`bunx playwright install chromium`. Start Studio in one terminal from the root.

```sh
NEXT_PUBLIC_API_URL=http://127.0.0.1:36790 bun run build:studio
cd apps/community-panel/studio
node ../../../node_modules/next/dist/bin/next start -H 127.0.0.1 -p 36791
```

In another terminal, run `bun --no-env-file browser/desktop.ts` from
`apps/engine`. The test starts its own API and callback listener on loopback.

## Update Minecraft registries

Run these checks at the repository root with network access.

```sh
bun scripts/data/generate-item-materials.ts --check
bun scripts/data/generate-minecraft-data.ts --check
```

Both read the pinned [PrismarineJS registry](https://github.com/PrismarineJS/minecraft-data)
in `scripts/data/registry.ts`. Check the Paper-to-registry mapping when adding a
target. Studio uses one version for its pickers. Omit `--check` to regenerate
the tables and review the diff. Runtime and ordinary builds use the committed data.
