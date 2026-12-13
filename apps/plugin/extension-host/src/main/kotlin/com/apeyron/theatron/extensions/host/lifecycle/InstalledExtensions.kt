package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.runtime.LifecycleContext
import java.util.Collections
import java.util.concurrent.TimeoutException
import java.util.function.Consumer
import java.util.function.Function
import java.util.logging.Level
import java.util.logging.Logger

/** An admitted extension that does not run, and why. */
class BlockedExtension(val artifact: VerifiedArtifact, val reason: Reason, val issues: List<ProviderIssue>) {
    /** In order of precedence: an installation report names the first reason among its blocked extensions. */
    enum class Reason(val wireName: String) {
        PROVIDER_MISSING("provider_missing"),
        PROVIDER_INCOMPATIBLE("provider_incompatible"),
        ACTIVATION_FAILED("activation_failed"),
    }
}

/**
 * The admitted code set of one installation and the lifecycle of each extension in it. Extensions run
 * in activation order; one that is blocked (by its providers, a failed or overrunning [initialize][com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension.initialize],
 * or a provider disabled later) takes its dependents with it and nothing else. A blocked extension stays
 * blocked until the server restarts, or, for a set that is [replace]d, until a replacement brings it back.
 * Every hook runs on the server thread.
 */
class InstalledExtensions @JvmOverloads constructor(
    artifacts: List<VerifiedArtifact>,
    loaded: List<LoadedExtension>,
    providerIssues: List<ProviderIssue>,
    private val scheduler: HostScheduler,
    private val logger: Function<String, Logger>,
    private val budgetMillis: Long = 5_000,
    private val nanoTime: () -> Long = System::nanoTime,
) {
    /** Every admitted artifact, blocked or not. */
    var artifacts: List<VerifiedArtifact> = artifacts.toList()
        private set
    /** The extensions whose providers resolved, in activation order. */
    var loaded: List<LoadedExtension> = loaded.toList()
        private set
    private var byId = artifacts.associateBy { it.id }
    private val blocked = linkedMapOf<String, BlockedExtension>()
    private val initialized = linkedSetOf<String>()
    /** The entries of the blocked extensions, rebuilt only after the blocked set changed: graph calls read it per invocation. */
    private var unavailable: Set<String>? = null

    init {
        require(budgetMillis > 0)
        providerIssues.groupBy { it.extensionId }.forEach { (id, issues) -> blocked[id] = block(id, issues) }
    }

    /** Initializes, in activation order, every runnable extension not yet started, and returns those that may run. */
    fun start(): List<LoadedExtension> {
        scheduler.assertServerThread()
        for (extension in loaded) {
            val id = extension.artifact.id
            if (id in blocked || id in initialized) continue
            val failure = run(extension, "initialize") { extension.runtime.initialize(it) }
            if (failure == null) { initialized.add(id); continue }
            logger.apply(id).log(Level.WARNING, "Extension initialization failed; it stays blocked until the server restarts", failure)
            run(extension, "shutdown") { extension.runtime.shutdown(it) }
            ActivationPlan.dependents(artifacts, setOf(id)).forEach {
                blocked.putIfAbsent(it, BlockedExtension(byId.getValue(it), BlockedExtension.Reason.ACTIVATION_FAILED, emptyList()))
            }
            unavailable = null
        }
        return runnable()
    }

    /**
     * A plugin was disabled: blocks the running extensions that declare it, and their dependents.
     * [retire] receives their IDs before their [shutdown][com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension.shutdown]
     * hooks run, in reverse activation order. Returns those IDs.
     */
    fun providerDisabled(plugin: String, retire: Consumer<Set<String>>): Set<String> {
        scheduler.assertServerThread()
        val declaring = loaded.filter { extension -> extension.artifact.id !in blocked &&
            extension.artifact.providers.any { it.plugin.equals(plugin, ignoreCase = true) } }
        if (declaring.isEmpty()) return emptySet()
        val missing = declaring.associate { extension -> extension.artifact.id to extension.artifact.providers
            .filter { it.plugin.equals(plugin, ignoreCase = true) }
            .map { ProviderIssue(extension.artifact.id, it.plugin, ProviderIssue.State.MISSING, null, it.versions) } }
        val ids = ActivationPlan.dependents(artifacts, missing.keys) - blocked.keys
        retire.accept(ids)
        loaded.asReversed().filter { it.artifact.id in ids }.forEach(::shutdown)
        ProviderCheck.causes(artifacts, missing, ids).forEach { (id, issues) -> blocked[id] = block(id, issues) }
        unavailable = null
        return ids
    }

    /**
     * Shuts down [retire], in reverse activation order, and forgets them. [artifacts] and their code [loaded] then join
     * the end of the activation order, and [providerIssues] block those whose providers did not resolve. Every other
     * extension keeps its state and is not initialized again; [start] initializes what joined.
     */
    fun replace(retire: Set<String>, artifacts: List<VerifiedArtifact>, loaded: List<LoadedExtension>, providerIssues: List<ProviderIssue>) {
        scheduler.assertServerThread()
        this.loaded.asReversed().filter { it.artifact.id in retire }.forEach(::shutdown)
        retire.forEach { blocked.remove(it); initialized.remove(it) }
        this.artifacts = this.artifacts.filter { it.id !in retire } + artifacts
        this.loaded = this.loaded.filter { it.artifact.id !in retire } + loaded
        byId = this.artifacts.associateBy { it.id }
        providerIssues.groupBy { it.extensionId }.forEach { (id, issues) -> blocked[id] = block(id, issues) }
        unavailable = null
    }

    /** Shuts down every initialized extension, in reverse activation order; [start] initializes them again. */
    fun stop() {
        scheduler.assertServerThread()
        loaded.asReversed().forEach(::shutdown)
    }

    fun runnable(): List<LoadedExtension> = loaded.filter { it.artifact.id !in blocked }
    fun blocked(): List<BlockedExtension> = blocked.values.toList()

    /** The entry IDs of every blocked extension: graphs that use one of them do not run. Cached until the blocked set changes. */
    fun unavailableEntries(): Set<String> = unavailable
        ?: Collections.unmodifiableSet(blocked.values.flatMapTo(mutableSetOf()) { it.artifact.entryIds }).also { unavailable = it }

    private fun shutdown(extension: LoadedExtension) {
        if (!initialized.remove(extension.artifact.id)) return
        run(extension, "shutdown") { extension.runtime.shutdown(it) }?.let {
            logger.apply(extension.artifact.id).log(Level.WARNING, "Extension shutdown failed", it)
        }
    }

    private fun block(id: String, issues: List<ProviderIssue>) =
        BlockedExtension(byId.getValue(id), issues.minOf { it.state }.reason, issues)

    private fun run(extension: LoadedExtension, hook: String, action: (LifecycleContext) -> Unit): Throwable? {
        val context = object : LifecycleContext { override val logger: Logger = this@InstalledExtensions.logger.apply(extension.artifact.id) }
        val started = nanoTime()
        val failure = try { action(context); null }
            catch (failure: Exception) { failure } catch (failure: LinkageError) { failure } catch (failure: AssertionError) { failure }
        val elapsed = (nanoTime() - started) / 1_000_000
        return failure ?: if (elapsed > budgetMillis) TimeoutException("${extension.artifact.id} $hook took ${elapsed} ms; the budget is $budgetMillis ms") else null
    }
}
