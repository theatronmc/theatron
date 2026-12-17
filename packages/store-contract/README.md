# Store contract

The types a Theatron store source answers with, shared by the engine's `STORE_MODULE`, Studio's
store and any store that wants to serve them. Licensed under Apache-2.0, like the extension SDK,
so a store need not be AGPL.

Amounts are data: the store decides prices, offers and what can be bought; Core only shows them.
`STORE_CONTRACT_VERSION` changes when a field changes meaning or goes away.
