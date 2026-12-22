"use client";

import { useEffect } from "react";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";

/**
 * Where the store sends the browser back after a person approves or declines a link
 * (the store contract's `LINK_RETURN_PATH`, this route). The store page finishes the link; only
 * the link's id and, after an approval, its one-time code are carried over, and the history entry
 * holding them is replaced.
 */
export default function StoreLinkReturn() {
  useEffect(() => {
    const returned = new URLSearchParams(location.search);
    const next = new URLSearchParams({ [LINK_RETURN_QUERY]: returned.get(LINK_RETURN_QUERY) ?? "" });
    const code = returned.get(LINK_CODE_QUERY);
    if (code) next.set(LINK_CODE_QUERY, code);
    location.replace("/workspace/store?" + next);
  }, []);
  return null;
}
