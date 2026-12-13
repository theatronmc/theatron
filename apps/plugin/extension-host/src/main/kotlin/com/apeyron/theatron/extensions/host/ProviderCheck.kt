package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.host.lifecycle.BlockedExtension
import com.apeyron.theatron.extensions.standard.ProviderVersions

/** A Paper plugin an extension's manifest declares it calls, with the accepted version range. */
data class ProviderRequirement(val plugin: String, val versions: String?)

/** A server plugin as provider resolution sees it; [classLoader] must expose only that plugin's classes. */
class ProviderPlugin(val version: String, val enabled: Boolean, val classLoader: ClassLoader)

/** Finds a server plugin by name, or null when none is installed. */
fun interface ProviderLookup {
    fun find(plugin: String): ProviderPlugin?
}

/** Why a declared provider blocks [extensionId]; [required] is the declared range, if any. */
data class ProviderIssue(val extensionId: String, val plugin: String, val state: State, val foundVersion: String?, val required: String?) {
    /** In order of precedence: an extension with several issues is blocked for the first state among them. */
    enum class State(val wireName: String, val reason: BlockedExtension.Reason) {
        MISSING("missing", BlockedExtension.Reason.PROVIDER_MISSING),
        INCOMPATIBLE("incompatible", BlockedExtension.Reason.PROVIDER_INCOMPATIBLE),
    }
}

/** The extensions whose declared providers all resolved, the provider class loaders each may see, and why the rest are blocked. */
class ProviderResolution internal constructor(
    val ready: List<VerifiedArtifact>,
    val classLoaders: Map<String, List<ClassLoader>>,
    val issues: List<ProviderIssue>,
)

/**
 * Resolves declared providers at activation: a missing or disabled plugin, or one whose version lies
 * outside the declared range, blocks the extension and whatever depends on it, and nothing else.
 */
object ProviderCheck {
    @JvmStatic fun resolve(artifacts: List<VerifiedArtifact>, lookup: ProviderLookup): ProviderResolution {
        val direct = linkedMapOf<String, List<ProviderIssue>>()
        val classLoaders = linkedMapOf<String, List<ClassLoader>>()
        for (artifact in artifacts) {
            val found = artifact.providers.map { it to lookup.find(it.plugin) }
            val issues = found.mapNotNull { (requirement, plugin) ->
                when {
                    plugin == null || !plugin.enabled ->
                        ProviderIssue(artifact.id, requirement.plugin, ProviderIssue.State.MISSING, null, requirement.versions)
                    requirement.versions != null && !ProviderVersions.contains(requirement.versions, plugin.version) ->
                        ProviderIssue(artifact.id, requirement.plugin, ProviderIssue.State.INCOMPATIBLE, plugin.version.take(64), requirement.versions)
                    else -> null
                }
            }
            if (issues.isEmpty()) classLoaders[artifact.id] = found.map { it.second!!.classLoader }
            else direct[artifact.id] = issues
        }
        val blocked = ActivationPlan.dependents(artifacts, direct.keys)
        val causes = causes(artifacts, direct, blocked)
        return ProviderResolution(
            artifacts.filter { it.id !in blocked },
            classLoaders.filterKeys { it !in blocked },
            artifacts.filter { it.id in blocked }.flatMap { causes.getValue(it.id) },
        )
    }

    /**
     * Why each of [blocked] is blocked: its own [direct] issues plus those of the [blocked] extensions it depends on,
     * transitively and re-addressed to it. An extension never inherits causes from a chain it does not depend on.
     */
    internal fun causes(artifacts: List<VerifiedArtifact>, direct: Map<String, List<ProviderIssue>>, blocked: Set<String>): Map<String, List<ProviderIssue>> {
        val byId = artifacts.associateBy { it.id }
        val causes = mutableMapOf<String, List<ProviderIssue>>()
        fun causes(id: String): List<ProviderIssue> = causes.getOrPut(id) {
            (direct[id].orEmpty() + byId.getValue(id).dependencies.filter { it.id in blocked }.flatMap { dependency ->
                causes(dependency.id).map { it.copy(extensionId = id) }
            }).distinct()
        }
        return blocked.associateWith(::causes)
    }
}
