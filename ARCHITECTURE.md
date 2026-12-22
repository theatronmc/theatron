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
