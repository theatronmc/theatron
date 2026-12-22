"use client";

import { useEffect } from "react";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";
import { keepLinkCode } from "@/features/store/link-code";

/**
 * Where the store sends the browser back after a person approves or declines a link
 * (the store contract's `LINK_RETURN_PATH`, this route). The store page finishes the link; only
 * the link's id goes on in the address, and the history entry holding the code is replaced. The
 * code waits in this tab's session storage, so it survives a sign-in on the way; a browser that
 * cannot keep it carries it in the address instead.
 */
export default function StoreLinkReturn() {
  useEffect(() => {
    const returned = new URLSearchParams(location.search);
    const linkId = returned.get(LINK_RETURN_QUERY) ?? "";
    const next = new URLSearchParams({ [LINK_RETURN_QUERY]: linkId });
    const code = returned.get(LINK_CODE_QUERY);
    if (code && !(linkId && keepLinkCode(linkId, code))) next.set(LINK_CODE_QUERY, code);
    location.replace("/workspace/store?" + next);
  }, []);
  return null;
}
