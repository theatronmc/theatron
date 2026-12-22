"use client";

import { useEffect } from "react";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";
import { keepLinkCode } from "@/features/store/public";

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
