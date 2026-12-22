"use client";

import { useEffect } from "react";
import { CHECKOUT_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";

export default function StoreCheckoutReturnRedirect() {
  useEffect(() => {
    const session = new URLSearchParams(location.search).get(CHECKOUT_RETURN_QUERY) ?? "";
    location.replace("/workspace/store/checkout?" + new URLSearchParams({ [CHECKOUT_RETURN_QUERY]: session }));
  }, []);
  return null;
}
