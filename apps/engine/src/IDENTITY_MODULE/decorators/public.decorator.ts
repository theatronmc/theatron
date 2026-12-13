import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC_KEY = "isPublic";

/**
 * Mark a route public — JwtAuthGuard lets it through even when applied globally.
 *
 * Takes an explicit boolean so a `@Public()` CONTROLLER can re-protect a single handler
 * with `@Public(false)`: the guard resolves handler metadata over class metadata, and
 * without an argument there was no way to express the override — the whole controller
 * was all-or-nothing.
 */
export const Public = (isPublic = true) => SetMetadata(IS_PUBLIC_KEY, isPublic);
