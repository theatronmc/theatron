# Store contract

The types a Theatron store source answers with, shared by the engine's `modules/store`, Studio's
store and any store that wants to serve them. Licensed under Apache-2.0, like the extension SDK,
so a store need not be AGPL.

Amounts are data: the store decides prices, offers and what can be bought; Core only shows them.

## Self-hosted purchases (contract version 1)

`STORE_CONTRACT_VERSION` is the version a self-hosted engine and a store agree on, sent on every
request as `Theatron-Store-Contract: 1`. The types are exported from the package root, which needs
zod's types but loads no zod; the runtime schemas are in `@apeyron-engineering/store-contract/schemas`.

- **Reading and writing.** A request is strict: a store refuses an unknown field. A response is read
  leniently: additive fields are ignored by older engines, so a store can add them without bumping
  the version. A signed manifest is the exception and keeps unknown fields, because its digest covers them.
- **Link.** A one-time exchange, as in the OAuth authorization-code flow with PKCE. The engine starts a
  link with its `instanceOrigin` and a `verifierChallenge` (S256: `BASE64URL(SHA256(ASCII(verifier)))`,
  unpadded, 43 characters), and a person approves it on the store's page. The store's return address is
  fixed to `instanceOrigin` at link time: after approving, the browser returns to `instanceOrigin` plus
  `LINK_RETURN_PATH` with `?link=<id>&code=<code>` (`LINK_RETURN_QUERY`, `LINK_CODE_QUERY`), a one-time
  approval code; after declining, with `?link=<id>` only. The engine there exchanges
  `{linkId, verifier, code}` once for the `instanceToken` and its workspace. The status read returns only
  a state, and an approved state alone never exchanges: anyone can start a link naming any origin, and
  the code, which reaches only the browser at that origin, is what ties the approval to the engine there.
  The store never calls the instance, keeps one live credential per instance and workspace, and may refuse
  an `instanceOrigin` it would not send a browser to (`INSTANCE_UNVERIFIED`). A checkout returns to
  `instanceOrigin` plus `CHECKOUT_RETURN_PATH` with `?session=<id>`. Paths: `INSTANCE_LINK_PATH` (start,
  and `/<linkId>` for the state), `INSTANCE_LINK_EXCHANGE_PATH` and `INSTANCE_LINK_REVOKE_PATH` (with
  `Authorization: Bearer <instanceToken>`). An engine tells Studio a workspace's link as a
  `StoreLinkView`, never with the credential. The approval code appears in the access logs of the
  return address; it is single-use and useless without the engine's verifier.
- **Checkout.** A linked engine opens a session at `CHECKOUT_SESSION_PATH` with its credential.
  Lines name an item or a bundle, optionally the shelf price shown, and a quantity, never a plan or
  an amount: the store prices every line itself. The browser goes to the session's `checkoutUrl`,
  the store's own page, where a person signed in to the store accepts the withdrawal waiver and
  pays; no payment field appears on the instance. The store then returns the browser to
  `instanceOrigin` plus `CHECKOUT_RETURN_PATH` with `?session=<id>` (`CHECKOUT_RETURN_QUERY`), and
  the engine reads the session's order at `CHECKOUT_SESSION_PATH/<id>` with the same credential;
  another link's session is `ORDER_NOT_FOUND`, and a session nobody started paying before
  `expiresAt` is `CHECKOUT_EXPIRED`. An order is `paid` only once the payment provider's signed
  confirmation reached the store. It carries a state, a total and the withdrawal waiver version and
  time (null until accepted, always set once paid). Amounts share one shape, `currency` and
  `unitAmount` in the smallest unit, like a shelf price.
- **Entitlements.** One per product, with the bundle line it came from when bought in a bundle, its
  state and the newest version the owner may pull.
- **Delivery.** Pulled, never pushed. A linked engine lists its entitlements at `ENTITLEMENTS_PATH`
  and reads a version's signed manifest at `entitlementManifestPath(id, version)`, with its
  credential; each file's `url` is fetched with the same credential. Another workspace's
  entitlement is `ENTITLEMENT_NOT_FOUND`, a version it may not pull `MANIFEST_NOT_FOUND`, and a
  refunded or withdrawn purchase `ENTITLEMENT_REFUNDED`. An item's manifest holds its document at
  `ITEM_DOCUMENT_PATH` (`storeItemDocumentSchema`: the content definition without its id, the slug
  to key it from and the item version it is pinned to) and each asset the document binds at
  `itemAssetPath(sha256, kind)`, nothing else.
- **Manifest.** Each file has `path`, `size`, `sha256` and a `url` that is a path on the store API
  origin, fetched with the instance credential. The `digest` is the SHA-256 of the manifest without
  `digest` and `signature`, canonicalized as RFC 8785 (arrays keep their order; the issuer orders
  `files`). The `signature` is Ed25519 over the 32 raw digest bytes, unpadded base64url. Public keys
  are published by `keyId` at `STORE_KEYS_PATH`. A verifier recomputes the digest from the canonical
  document and checks the signature over that value; it never trusts the `digest` field, only compares it.
- **Catalog.** A page of items and bundles, with an optional `store: { name }` that Studio shows instead of the store's address.
- **Errors.** `{error: {code, message}}` with a code from `STORE_ERROR_CODES`; `RATE_LIMITED` may add
  `retryAfterSeconds`. An engine reports its own read failures to Studio with `STORE_FAILURES`
  (`STORE_UNAVAILABLE`, `STORE_INCOMPATIBLE`, `RATE_LIMITED`, `STORE_REQUEST_INVALID`).

## Verifying a delivery

`@apeyron-engineering/store-contract/verify` holds the checks that decide whether a delivered item
is exactly what was sold. Every engine runs these same checks. It depends on nothing but `node:crypto`, and is separate from the root so
a browser bundle of the types never loads it.

- `canonicalJson` and `canonicalDigest`: RFC 8785 and its SHA-256 (lowercase hex).
- `verifyManifest(manifest, keys)`: it does not parse. The caller parses the manifest with
  `signedManifestSchema` first, which checks every field's shape, including `size` and the `sha256`
  format. It takes the store's
  published `StoreKeys` and selects the key by `manifest.keyId` (a retired key still verifies what
  it signed). It recomputes the digest from the document without `digest` and `signature`, rejects
  a received `digest` that differs, and verifies the Ed25519 signature over the 32 raw digest bytes.
  It never throws; it returns `{ok: true, digest}` or `{ok: false, reason}`, with one reason per cause:
  `malformed` (an unsafe path, paths that differ only by case, a file address that is not a path
  on the store origin, or a document with no canonical form), `contract-unsupported`
  (`contract` is not `STORE_CONTRACT_VERSION`), `key-unknown` (`keyId` is not published),
  `digest-mismatch`, `key-invalid` (the published key is not 32 raw Ed25519 bytes, or the list holds an entry that is not an object when no key matches) and
  `signature-invalid`.
- `manifestDigest(manifest)`: the digest an issuer signs, the canonical digest of the manifest
  without `digest` and `signature`.
- `verifyFile(bytes, {size, sha256})`: the exact size, then the SHA-256.
- `isManifestPath`, `hasUniquePaths` and `isStoreUrlPath`: the path rules, shared with `signedManifestSchema`.
