import { expect, test } from "bun:test";
import { ApiError } from "@/lib/api-transport";
import { signInError } from "./sign-in-error";

test("only a refused email or password is reported as wrong credentials", () => {
  expect(signInError(new ApiError(401, "Unauthorized"))).toBe("invalid_credentials");
  expect(signInError(new ApiError(400, "Bad Request"))).toBe("invalid_credentials");
  expect(signInError(new ApiError(429, "Too Many Requests"))).toBe("rate_limited");
  expect(signInError(new ApiError(503, "Unavailable"))).toBe("unknown");
  expect(signInError(new TypeError("Failed to fetch"))).toBe("unknown");
});
