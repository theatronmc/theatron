# Store contract

The types a Theatron store source answers with, shared by the engine's `STORE_MODULE`, Studio's
store and any store that wants to serve them. Licensed under Apache-2.0, like the extension SDK,
so a store need not be AGPL.

Amounts are data: the store decides prices, offers and what can be bought; Core only shows them.

## Self-hosted purchases (contract version 1)

`STORE_CONTRACT_VERSION` is the version a self-hosted engine and a store agree on, sent on every
request as `Theatron-Store-Contract: 1`. The types are exported from the package root, which needs
zod's types but loads no zod; the runtime schemas are in `@apeyron-engineering/store-contract/schemas`.

- **Link.** A one-time exchange, as in the OAuth device flow with PKCE. The engine starts a link with its
  `instanceOrigin` and a `verifierChallenge` (S256: `BASE64URL(SHA256(ASCII(verifier)))`, unpadded, 43 characters), a person approves
  it, and the status read returns only a state. The engine then exchanges `{linkId, verifier}` once for
  the `instanceToken` and its workspace. The store's return address is fixed to `instanceOrigin` at link
  time; a checkout returns to `instanceOrigin` plus `CHECKOUT_RETURN_PATH` with `?session=<id>`.
- **Checkout.** Lines name an item or a bundle and a quantity, never a plan. An order has a state, a
  total and the withdrawal waiver version and time (null until paid). Amounts share one shape,
  `currency` and `unitAmount` in the smallest unit, like a shelf price.
- **Entitlements.** One per product, with the bundle line it came from when bought in a bundle, its
  state and the newest version the owner may pull.
- **Manifest.** Each file has `path`, `size`, `sha256` and a `url` that is a path on the store API
  origin, fetched with the instance credential. The `digest` is the SHA-256 of the manifest without
  `digest` and `signature`, canonicalized as RFC 8785 (arrays keep their order; the issuer orders
  `files`). The `signature` is Ed25519 over the 32 raw digest bytes, unpadded base64url. Public keys
  are published by `keyId` at `STORE_KEYS_PATH`. A verifier recomputes the digest from the canonical
  document and checks the signature over that value; it never trusts the `digest` field, only compares it.
- **Errors.** `{error: {code, message}}` with a code from `STORE_ERROR_CODES`; `RATE_LIMITED` may add
  `retryAfterSeconds`.
