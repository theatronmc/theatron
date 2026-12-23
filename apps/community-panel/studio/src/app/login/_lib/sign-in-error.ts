import { ApiError } from "@/lib/api-transport";

export type SignInError = "invalid_credentials" | "rate_limited" | "unknown";

export function signInError(refusal: unknown): SignInError {
  if (!(refusal instanceof ApiError)) return "unknown";
  if (refusal.status === 401 || refusal.status === 400) return "invalid_credentials";
  return refusal.status === 429 ? "rate_limited" : "unknown";
}
