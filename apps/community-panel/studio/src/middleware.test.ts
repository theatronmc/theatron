import { expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { present } from "@/lib/test-support";
import { middleware } from "./middleware";

test("a signed-out visitor is sent to sign in, remembering where they went but never a store link's code", () => {
  const response = middleware(new NextRequest("https://studio.example.test/workspace/store?link=l1&code=secret-code"));
  const login = new URL(present(response.headers.get("location"), "the sign-in redirect"));
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("from")).toBe("/workspace/store?link=l1");
  expect(response.headers.get("location")).not.toContain("secret-code");
});

test("a signed-in visitor goes on", () => {
  const request = new NextRequest("https://studio.example.test/workspace/store?link=l1&code=c", {
    headers: { cookie: "access_token=t" },
  });
  expect(middleware(request).headers.get("location")).toBeNull();
});
