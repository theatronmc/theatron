package com.apeyron.theatron.plugin.extensions.local

import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.InstallationSnapshot
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/** The engine's view of the local folder: the manifests and digests of what loaded, and the IDs of what was refused. */
object LocalExtensionReport {

    @JvmStatic fun body(sessionId: String, host: InstallationSnapshot): JsonObject = JsonObject().apply {
        addProperty("protocol", 1)
        addProperty("sessionId", sessionId)
        val rows = JsonArray()
        val optional = mutableListOf<Triple<JsonObject, String, JsonArray>>()
        val reported = mutableSetOf<String>()
        for (local in host.local().loaded().sortedBy { it.artifact().id }) {
            if (rows.size() >= LocalExtensionLimits.EXTENSIONS || !reported.add(local.artifact().id)) continue
            val artifact = local.artifact()
            val blocked = local.blocked()
            rows.add(JsonObject().apply {
                addProperty("id", artifact.id)
                addProperty("state", if (blocked == null) "active" else "blocked")
                blocked?.let { addProperty("reason", it.reason()) }
                add("manifest", artifact.manifest())
                addProperty("manifestSha256", artifact.manifestSha256)
                addProperty("artifactSha256", artifact.artifactSha256)
                val issues = blocked?.issues().orEmpty().take(LocalExtensionLimits.PROVIDER_ISSUES)
                if (issues.isNotEmpty()) optional.add(Triple(this, "providerIssues", JsonArray().apply { issues.forEach { issue -> add(JsonObject().apply {
                    addProperty("plugin", issue.plugin); addProperty("state", issue.state.wireName)
                    issue.foundVersion?.let { addProperty("foundVersion", it) }; issue.required?.let { addProperty("required", it) }
                }) } }))
                val skipped = host.skippedBy().filterValues { artifact.id in it }.keys.sorted().take(LocalExtensionLimits.SKIPPED_GRAPHS)
                if (skipped.isNotEmpty()) optional.add(Triple(this, "skippedGraphs", JsonArray().apply { skipped.forEach(::add) }))
            })
        }
        // A jar refused for the reserved namespace stays on its server: the console names it, the engine is not told.
        // Refusals with no readable ID cannot be named; a twin of a loaded ID is already explained by that row.
        for (refusal in host.local().refused().sortedBy { it.id }) {
            val id = refusal.id ?: continue
            if (rows.size() >= LocalExtensionLimits.EXTENSIONS || refusal.reason == LocalRefusal.Reason.RESERVED_ID ||
                id.startsWith(LocalExtensionFolder.RESERVED_NAMESPACE) || !reported.add(id)) continue
            rows.add(JsonObject().apply { addProperty("id", id); addProperty("state", "refused"); addProperty("reason", refusal.reason.wireName) })
        }
        add("extensions", rows)
        // Keep every identity and manifest, then fit optional evidence inside the gateway's JSON body limit.
        var remaining = 2 * 1024 * 1024 - toString().toByteArray().size
        for ((row, key, values) in optional) {
            val cost = key.length + 4 + values.toString().toByteArray().size
            if (cost > remaining) continue
            row.add(key, values)
            remaining -= cost
        }
    }
}
