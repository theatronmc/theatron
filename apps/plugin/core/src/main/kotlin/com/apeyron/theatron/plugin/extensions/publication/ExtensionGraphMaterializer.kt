package com.apeyron.theatron.plugin.extensions.publication

import com.apeyron.theatron.api.MainThread
import com.apeyron.theatron.api.MainThreadCall
import com.apeyron.theatron.api.runtime.*
import com.apeyron.theatron.extensions.host.PublicationQualification
import com.apeyron.theatron.extensions.host.VerifiedArtifact
import com.apeyron.theatron.extensions.host.lifecycle.HostScheduler
import com.apeyron.theatron.extensions.standard.ConfigurationReference
import com.apeyron.theatron.extensions.standard.PublicationWire
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.ArtifactEvidence
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.PublicationHostSnapshot
import com.apeyron.theatron.plugin.runtime.ExtensionCodeMismatchException
import com.apeyron.theatron.plugin.runtime.LocalExtensionsChangedException
import com.google.gson.JsonObject
import java.util.function.Supplier
import java.util.function.Consumer
import java.util.function.LongSupplier

/** Trusted kernel materializer; extension classes never participate in snapshot qualification. */
class ExtensionGraphMaterializer(
    private val scheduler: HostScheduler,
    private val mainThread: MainThread,
    private val host: Supplier<PublicationHostSnapshot>,
    /** Cheap: read on every graph call, so it must not rebuild a host snapshot. */
    private val unavailableEntries: Supplier<Set<String>>,
    private val warn: Consumer<String>,
    private val localChanged: Runnable,
    private val currentLocalEpoch: LongSupplier,
) : RuntimeMaterializer, com.apeyron.theatron.api.flow.FlowInvocationContract, com.apeyron.theatron.api.flow.RetainedFlowInvocationContract {
    private val programs = PublishedGraphPrograms(scheduler)
    private data class EntryOwner(val id: String, val artifactSha256: String)
    private data class LocalPins(val ids: Set<String> = emptySet(), val owners: Map<String, EntryOwner> = emptyMap())
    private var publishedLocal = LocalPins()
    private var waitingForLocalScan = false

    fun localScanFinished(): Boolean {
        scheduler.assertServerThread()
        val waiting = waitingForLocalScan
        waitingForLocalScan = false
        return waiting
    }

    fun usesLocalPins(changed: Set<String>): Boolean {
        scheduler.assertServerThread()
        return changed.any { it in publishedLocal.ids }
    }

    override fun invoke(graphKey: String, eventNodeId: String, occurrence: com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence, journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal?): java.util.concurrent.CompletionStage<com.apeyron.theatron.api.flow.FlowInvocationContract.Result> {
        if (!programs.accepts(graphKey)) return java.util.concurrent.CompletableFuture.completedFuture(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED)
        val running = programs.invoke(graphKey, eventNodeId, occurrence, journal).toCompletableFuture()
        val result = java.util.concurrent.CompletableFuture<com.apeyron.theatron.api.flow.FlowInvocationContract.Result>()
        result.whenComplete { _, _ -> if (result.isCancelled) running.cancel(false) }
        running.whenComplete { success, error -> result.complete(
            if (error == null && success == true) com.apeyron.theatron.api.flow.FlowInvocationContract.Result.COMPLETED
            else com.apeyron.theatron.api.flow.FlowInvocationContract.Result.FAILED) }
        return result
    }

    override fun eventEntry(graphKey: String, eventNodeId: String): String? = programs.eventEntry(graphKey, eventNodeId)

    override fun invoke(program: com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program, root: String,
        event: com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence, journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal) =
        programs.invokeRetained(program, root, event, journal)

    private fun retainedQualifier(context: RuntimeMaterializationContext, captured: PublicationHostSnapshot): (com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program) -> com.google.gson.JsonObject = { saved ->
        val live = host.get()
        check(live.runtime() === captured.runtime() && live.runtime()?.active == true && live.contracts() == captured.contracts()
            && live.platform() == captured.platform() && context.exactTarget() == live.platform().target) { "Retained program host is no longer qualified" }
        com.apeyron.theatron.extensions.host.RetainedPublicationQualification.qualify(saved.publicationLock(), saved.publishedGraph(),
            live.artifacts(), live.platform(), live.contracts(), live.local()) { requested ->
            val retained = saved.retainedReferences()
            val current = context.references().resolve(requested.map { RuntimeResourceReference(it.kind, it.key) }.filterNot { it in retained }.toSet())
            (current + retained).mapKeys { ConfigurationReference(it.key.kind(), it.key.key()) }
        }
    }

    override fun referenceKinds() = setOf("theatron:flow-program")
    override fun resolveReferences(context: RuntimeMaterializationContext, resources: List<RuntimeResourceView>, requested: Set<RuntimeResourceReference>) =
        resources.filter { it.kind() == GRAPH_KIND && it.key().startsWith("module:") }
            .associate { RuntimeResourceReference("theatron:flow-program", it.key()) to it.body()["graphSha256"].asString }
            .filterKeys { it in requested }

    fun skippedGraphs(): Set<String> = programs.skippedGraphs()

    fun skippedGraphEntries(): Map<String, Set<String>> = programs.skippedGraphEntries()
    fun withheldGraphExtensions(): Map<String, Set<String>> = programs.withheldGraphExtensions()

    /** Whether the active publication has a graph that uses one of [entries]: a change to their extension affects it. */
    fun usesEntries(entries: Set<String>): Boolean = programs.usesEntries(entries)

    override fun descriptor() = RuntimeMaterializerDescriptor("graphs", listOf(
        RuntimeResourceKind(LOCK_KIND, 1), RuntimeResourceKind(GRAPH_KIND, 1)), listOf(CAPABILITY))

    override fun prepare(context: RuntimeMaterializationContext, resources: List<RuntimeResourceView>): PreparedRuntimeMaterialization {
        require(resources.size <= 2049 && resources.map { it.key() }.distinct().size == resources.size) { "Invalid graph resource set" }
        require(resources.all { it.schemaVersion() == 1 && it.kind() in setOf(LOCK_KIND, GRAPH_KIND) }) { "Unsupported graph resource" }
        var nextLocal = LocalPins()
        val transition = if (resources.isEmpty()) onMain {
            val captured = host.get()
            programs.prepare(if (context.isLocal) null else captured.runtime(), emptyMap(),
                qualifyRetained = if (context.isLocal) null else retainedQualifier(context, captured)) {}
        } else {
            require(!context.isLocal) { "Extension graphs require a verified deployment" }
            val locks = resources.filter { it.kind() == LOCK_KIND }
            val graphs = resources.filter { it.kind() == GRAPH_KIND }.associate { it.key() to it.body() }
            require(locks.size == 1 && locks.single().key() == "server:extension-lock" && graphs.isNotEmpty()) { "Graphs require one canonical publication lock" }
            val lock = PublicationWire.read(locks.single().body(), PublicationWire.Kind.PUBLICATION_LOCK)
            val dependencyLock = lock.getAsJsonObject("dependencyLock")
            val requiresFirstParty = !dependencyLock.getAsJsonArray("releases").isEmpty
            val localPins = lock.getAsJsonArray("localExtensions")?.associate {
                it.asJsonObject["id"].asString to it.asJsonObject
            }.orEmpty()
            val requested = lock.getAsJsonArray("resources").map {
                RuntimeResourceReference(it.asJsonObject["kind"].asString, it.asJsonObject["key"].asString)
            }.toSet()
            val identities = context.references().resolve(requested)
            val (captured, previousOwners) = onMain {
                val snapshot = host.get().also {
                    if (localPins.isNotEmpty() && !it.localScanComplete()) {
                        waitingForLocalScan = true
                        throw RuntimePreparationDeferredException("Waiting for the local extension scan")
                    }
                    if (requiresFirstParty && (it.runtime()?.active != true || !it.firstPartyActive()))
                        throw RuntimePreparationDeferredException("Extension code admission is not ready")
                }
                snapshot to publishedLocal.owners
            }
            require(context.exactTarget() == captured.platform().target) { "Publication has no matching installed host" }
            val running = captured.artifacts().map { ArtifactEvidence(it.id, it.version, it.artifactSha256, it.manifestSha256) }
            if (requiresFirstParty) codeSetDifference(dependencyLock, running)?.let { throw ExtensionCodeMismatchException(it) }
            val installed = if (requiresFirstParty) captured.artifacts() else emptyList()
            val runtime = captured.runtime()?.takeIf { it.active }
            val local = localMatch(localPins, captured.local())
            val owners = previousOwners.filterValues { owner -> localPins[owner.id]?.get("artifactSha256")?.asString == owner.artifactSha256 } +
                local.matched.flatMap { artifact -> artifact.entryIds.map { it to EntryOwner(artifact.id, artifact.artifactSha256) } }
            nextLocal = LocalPins(localPins.keys, owners)
            val localHolds = if (local.mismatches.isEmpty()) emptyMap() else {
                val known = (installed + local.matched).flatMap { it.entryIds }.toSet()
                val currentOwners = captured.local().filter { it.id in local.mismatches }
                    .flatMap { artifact -> artifact.entryIds.map { it to artifact.id } }.toMap()
                graphs.mapValues { (_, body) -> entryIds(body) - known }.filterValues { it.isNotEmpty() }
                    .mapValues { (_, entries) ->
                        val mismatchingOwners = entries.mapNotNull { entry ->
                            owners[entry]?.id?.takeIf { it in local.mismatches } ?: currentOwners[entry] ?:
                                local.mismatches.keys.singleOrNull { it.substringBefore(':') == entry.substringBefore(':') }
                        }.toSet()
                        PublishedGraphPrograms.WithheldGraph(entries, mismatchingOwners)
                    }
            }
            val withheld = localHolds.toMutableMap()
            for ((key, hold) in localHolds) {
                val pairedKey = when {
                    key.startsWith("flow-page-extension-trigger/") -> "module:global/" + key.substringAfter('/')
                    key.startsWith("module:global/") -> "flow-page-extension-trigger/" + key.substringAfter('/')
                    else -> continue
                }
                if (pairedKey in graphs) {
                    val pairedHold = localHolds[pairedKey]
                    withheld[pairedKey] = if (pairedHold == null) hold else PublishedGraphPrograms.WithheldGraph(
                        hold.entries + pairedHold.entries, hold.extensions + pairedHold.extensions)
                }
            }
            val qualified = PublicationQualification.qualify(lock, graphs, installed, captured.platform(), captured.contracts(),
                identities.mapKeys { ConfigurationReference(it.key.kind(), it.key.key()) }, local.matched, withheld.keys)
            withheld.forEach { (key, graph) ->
                val reasons = graph.extensions.mapNotNull(local.mismatches::get).ifEmpty { local.mismatches.values.toList() }
                warn.accept("Graph $key does not run: ${reasons.joinToString("; ")}")
            }
            onMain {
                if (host.get().localEpoch() != captured.localEpoch()) throw RuntimePreparationDeferredException("Local extensions changed during preparation")
                val runnable = qualified.graphs()
                programs.prepare(runtime, runnable,
                    runnable.keys.filter { it.startsWith("module:") || it.startsWith("item:interaction/") }.toSet(), retainedQualifier(context, captured),
                    pinnedAvailability(captured, local.matched), withheld) {
                    val live = host.get()
                    // A local reload keeps the generation but changes its code: the epoch says whether this one was prepared for it.
                    if (live.localEpoch() != captured.localEpoch()) throw LocalExtensionsChangedException()
                    check(live.runtime() === captured.runtime() && (runtime == null || runtime.active) && live.contracts() == captured.contracts()
                        && live.platform() == captured.platform()) { "Installed graph host changed during publication" }
                    check(context.references().resolve(requested) == identities) { "Candidate reference ownership changed during publication" }
                }
            }
        }
        return object : PreparedRuntimeMaterialization {
            private var previousPins: LocalPins? = null
            override fun id() = "graphs"
            override fun apply() = transition.apply()
            override fun publish() = Unit // No event admission before successful durability.
            override fun finalizePublication() {
                transition.finalizePublication()
                previousPins = publishedLocal
                publishedLocal = nextLocal
            }
            override fun afterPublish() {
                transition.afterPublish()
                if (nextLocal.ids.isNotEmpty() || previousPins?.ids?.isNotEmpty() == true) localChanged.run()
            }
            override fun discard() = transition.discard()
            override fun compensate(previousContext: RuntimeMaterializationContext, previousResources: List<RuntimeResourceView>) {
                previousPins?.let { publishedLocal = it }
                transition.compensate()
            }
        }
    }

    private data class LocalMatch(val matched: List<VerifiedArtifact>, val mismatches: Map<String, String>)

    private fun localMatch(pins: Map<String, JsonObject>, loaded: List<VerifiedArtifact>): LocalMatch {
        val byId = loaded.associateBy { it.id }
        val matched = mutableListOf<VerifiedArtifact>()
        val mismatches = linkedMapOf<String, String>()
        for ((id, pin) in pins) {
            val artifact = byId[id]
            when {
                artifact == null -> mismatches[id] = "local extension $id is not active"
                !PublicationQualification.matchesLocalPin(artifact, pin) ->
                    mismatches[id] = "local extension $id differs from the published ${pin["version"].asString}"
                else -> matched.add(artifact)
            }
        }
        return LocalMatch(matched, mismatches)
    }

    /** Callable programs check their old pins as soon as the local generation changes, before a republish finishes. */
    private fun pinnedAvailability(captured: PublicationHostSnapshot, pinned: List<VerifiedArtifact>): () -> Set<String> {
        if (pinned.isEmpty()) return { unavailableEntries.get() }
        var epoch = captured.localEpoch()
        var changed = emptySet<String>()
        return {
            val latest = currentLocalEpoch.asLong
            if (latest != epoch) {
                val running = host.get().local().associateBy { it.id }
                changed = pinned.filter { artifact ->
                    val actual = running[artifact.id]
                    actual == null || actual.artifactSha256 != artifact.artifactSha256 || actual.manifestSha256 != artifact.manifestSha256
                }.flatMap { it.entryIds }.toSet()
                epoch = latest
            }
            val unavailable = unavailableEntries.get()
            if (changed.isEmpty()) unavailable else unavailable + changed
        }
    }

    private fun entryIds(graph: JsonObject): Set<String> =
        graph.getAsJsonObject("compiled")?.getAsJsonArray("nodes")?.mapNotNull { it.asJsonObject["entryId"]?.asString }.orEmpty().toSet()

    private fun <T> onMain(block: () -> T): T {
        if (scheduler.isServerThread()) return block()
        var result: T? = null
        MainThreadCall.run(mainThread) { result = block() }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    companion object {
        /**
         * Null when the running code is exactly the lock's release set; otherwise up to three differences, worded for
         * either direction: [ExtensionCodeMismatchException] says whether a restart or a new publication resolves them.
         */
        @JvmStatic fun codeSetDifference(dependencyLock: JsonObject, running: List<ArtifactEvidence>): String? {
            val pins = dependencyLock.getAsJsonArray("releases").map { it.asJsonObject }
            val byId = running.associateBy { it.id() }
            val differences = pins.mapNotNull { pin ->
                val id = pin["extensionId"].asString
                val version = pin["version"].asString
                val actual = byId[id]
                when {
                    actual == null -> "$id $version is not loaded"
                    actual.version() != version -> "$id ${actual.version()} runs, the publication needs $version"
                    actual.artifactSha256() != pin["artifactSha256"].asString || actual.manifestSha256() != pin["manifestSha256"].asString ->
                        "$id $version runs another build"
                    else -> null
                }
            } + running.filter { artifact -> pins.none { it["extensionId"].asString == artifact.id() } }
                .map { "${it.id()} ${it.version()} runs, the publication does not use it" }
            if (differences.isEmpty()) return null
            return differences.take(3).joinToString("; ") + if (differences.size > 3) "; ${differences.size - 3} more" else ""
        }

        const val CAPABILITY = com.apeyron.theatron.plugin.link.GatewayContract.EXTENSION_GRAPH_RUNTIME_CAPABILITY
        const val LOCK_KIND = "theatron:extensions.lock"
        const val GRAPH_KIND = "theatron:flow.graph"
    }
}
