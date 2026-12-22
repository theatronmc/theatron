"use client";

import { useEffect } from "react";
import { CHECKOUT_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";

/**
 * Where the store sends the browser back after its checkout page (the store contract's
 * `CHECKOUT_RETURN_PATH`, this route). Only the session's id goes on, to the workspace's purchase
 * page, which reads how the order stands from the engine; the history entry is replaced.
 */
export default function StoreCheckoutReturnRedirect() {
  useEffect(() => {
    const session = new URLSearchParams(location.search).get(CHECKOUT_RETURN_QUERY) ?? "";
    location.replace("/workspace/store/checkout?" + new URLSearchParams({ [CHECKOUT_RETURN_QUERY]: session }));
  }, []);
  return null;
}
