# How a Flow reaches a server

A Flow is a graph of events and actions. Try the greeting in the
[walkthrough](CONTRIBUTING.md#publish-to-a-local-paper-server) and follow
one change across these boundaries.

| Step         | Where to start                                                                                          | Responsibility                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Edit         | [Studio](apps/community-panel/studio/src/features)                                                      | Display the graph and send edits through the authenticated API. A saved page is still a draft. |
| Save         | [Engine](apps/engine/src/community/application.ts)                                                      | Authenticate the user, check workspace membership and persist the draft in PostgreSQL.         |
| Publish      | [Engine modules](apps/engine/src)                                                                       | Validate the selected content and prepare a version for the linked server.                     |
| Build a pack | [Worker](apps/engine/src/community/resource-pack-worker.ts) and [compiler](apps/resource-pack-compiler) | Process queued pack builds and put generated assets in object storage.                         |
| Apply        | [Paper kernel](apps/plugin/core) and [modules](apps/plugin/modules)                                     | Verify the delivery, activate the content and handle gameplay events.                          |

## Where to make a change

Keep shared request and response types in [shared-types](packages/shared-types).
An editor change belongs in Studio. Enforce permissions and validation in
the engine even when the editor already checks them. Put database queries
in repositories and schema changes in [Community migrations](migrations/community).

The [plugin targets](apps/plugin/targets.json) describe server, Java and
protocol versions. The contributor checks exercise Paper 1.21.4 and 26.2.
Use the [SDK](apps/extension-sdk) for extension contracts. A change to a
wire format needs a matching reader, writer and fixture.

## Runtime boundaries

The default development command starts Studio, the API and PostgreSQL.
Publishing packs adds the worker, Redis and object storage. Paper connects
as a separate process. Keep signing keys, credentials and local data under
your control. The local walkthrough needs no hosted service. Installation
reporting can be previewed in Account and delivery is disabled.

## Engine layering

The engine is a set of modules under `apps/engine/src/modules`, plus `shared` and the application
that assembles them. They form an ordered list, and a module imports itself and lower layers only.
Lint refuses any other import (`CODING_STANDARDS.md`, section Import graph).

From lowest to highest:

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
11. the application: `community/`, `bootstrap.ts`, the module registry, the entity list and the
    process entry points

The order is the one the imports already follow, so no module needed to move for it to hold.
Each place is there because of an import that goes down:

- `shared` is the bottom and imports no module. Every module imports it.
- `s3` imports only `shared`, and `identity` imports it.
- `tenancy` imports `identity`, and `identity` never imports `tenancy`.
- `core` imports `identity`, `tenancy` and `s3`. `authoring` imports `core`, and `gateway` imports
  `authoring` and `core`.
- `intent` imports `gateway` and `core`. `permissions` imports `intent`, `gateway` and `authoring`.
- The last four are leaves: they import lower layers, and no module imports them. They are peers on
  one line, so they do not import each other. When two peers need each other, one moves above the
  other in this list and the list changes in the same commit.

The application is the one place that may import any module. Lint treats `community/` and the files
directly under `apps/engine/src` as the application layer: they import any module through its public
entry, and no module imports them. A shorter, explicit list of files is the composition root, the
files that assemble modules and may import any file of a module. `COMPOSITION_ROOT` in
`eslint/rules/engine-public-entry.mjs` names them (`CODING_STANDARDS.md`, section Engine layer order).

### Fix an upward import

Never add an exception. Invert the dependency instead:

- **A port owned by the lower module.** The lower module declares an abstract class in `ports/`
  with the methods it needs, and exports it from its public entry. The higher module implements the
  port and the Nest module binds it with `useExisting`. The lower module then depends on its own
  port, and the higher one depends on the lower. When the lower module cannot see the higher one's
  providers, the application binds the port in `module-ports.module.ts`, a global module. The lower
  module injects the port, so a missing implementation fails when the application boots.
- **An event.** When the lower module only announces that something happened, it emits the event,
  and the higher module handles it. The event type belongs to the lower module.
- **Move the code.** When the code needs both sides, it goes into the higher module, or into the
  application when it only wires modules together.
