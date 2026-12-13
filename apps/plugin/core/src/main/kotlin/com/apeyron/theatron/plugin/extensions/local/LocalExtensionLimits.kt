package com.apeyron.theatron.plugin.extensions.local

/** The engine's bounds on what a server reports about its extensions; `limits` in `local-sync-v1.json` pins them to the TypeScript side. */
object LocalExtensionLimits {
    const val EXTENSIONS = 32
    const val MANIFEST_BYTES = 1_048_576
    const val MANIFEST_TOTAL_BYTES = 2 * 1024 * 1024 - 64 * 1024
    const val PROVIDER_ISSUES = 16
    const val SKIPPED_GRAPHS = 32
    const val REPORTED_STATES = 128
}
