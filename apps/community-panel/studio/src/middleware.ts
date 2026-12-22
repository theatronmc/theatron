import { NextResponse, type NextRequest } from "next/server";
import { LINK_CODE_QUERY } from "@apeyron-engineering/store-contract/schemas";

/**
 * Sends a signed-out visitor to sign in, remembering where they were going. A store link's one-time
 * code is never remembered: it would ride the sign-in page's address and history.
 */
export function middleware(req: NextRequest) {
  if (req.cookies.has("access_token")) return NextResponse.next();
  const url = new URL("/login", req.url);
  const search = new URLSearchParams(req.nextUrl.search);
  search.delete(LINK_CODE_QUERY);
  const query = search.toString();
  url.searchParams.set("from", req.nextUrl.pathname + (query ? "?" + query : ""));
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/workspace/:path*"] };
