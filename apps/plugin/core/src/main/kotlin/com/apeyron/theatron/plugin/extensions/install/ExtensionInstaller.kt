package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator
import com.apeyron.theatron.plugin.extensions.local.LocalExtensionReport
import com.apeyron.theatron.plugin.link.TheatronHttp
import com.apeyron.theatron.plugin.runtime.InstallationIdentity
import com.apeyron.theatron.plugin.runtime.InstallationIdentityStore
import com.google.gson.JsonObject
import org.bukkit.Bukkit
import org.bukkit.plugin.java.JavaPlugin
import java.security.MessageDigest
import java.util.Optional
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicReference
import java.util.function.BiFunction
import java.util.function.BooleanSupplier
import java.util.function.Supplier

/** Cloud polling and reports own no gameplay operations; all host transitions cross the server thread. */
class ExtensionInstaller(
    private val plugin: JavaPlugin,
    private val host: ExtensionCoordinator,
    private val engineUrl: Supplier<String>,
    private val identity: Supplier<Optional<InstallationIdentity>>,
    private val localDevelopment: BooleanSupplier,
    private val provision: BiFunction<Long, JsonObject, CompletableFuture<DistributionOutcome>>,
    target: String,
    javaRelease: Int,
    private val coldStart: ColdStartAdmission? = null,
) : AutoCloseable {
    private class Session(val owner: Long, val id: String) {
        val api = AtomicReference<InstallationHttp?>()
        val progress = AtomicReference<InstallationProgress?>()
        val reports = InstallationReportSequence()
        var prepared: List<ArtifactRequest>? = null
        var provisioning: CompletableFuture<DistributionOutcome>? = null
        var provisioningDigest: String? = null
        /** The digest of the local report the Engine accepted, and of the one it refused (logged once). */
        @Volatile var localDigest: String? = null
        @Volatile var localRefused: String? = null
    }
    /** What the host allowed when this installer came to activate, decided on the server thread. */
    private sealed interface Activation {
        class Adopt(val pending: CompletableFuture<*>) : Activation
        object Running : Activation
        object Restart : Activation
        class Started(val generation: CompletableFuture<RuntimeGeneration>) : Activation
    }
    private val work = InstallationTaskLane("theatron-extension-install")
    private val reporting = InstallationTaskLane("theatron-extension-report")
    private val localSync = InstallationTaskLane("theatron-extension-local")
    private val timer: org.bukkit.scheduler.BukkitTask
    private val httpWorkers = Executors.newFixedThreadPool(4) { task -> Thread(task, "theatron-extension-http").apply { isDaemon = true } }
    private val http = TheatronHttp.newClient(httpWorkers)
    private val artifacts = InstallationArtifacts(ColdStartAdmission.cacheDirectory(plugin), http, HostPlatform(target, javaRelease))
    private val current = AtomicReference<Session?>()
    @Volatile private var closed = false
    private var installationOwner: String? = null // Only the serial acquisition worker writes this.

    init { timer = Bukkit.getScheduler().runTaskTimer(plugin, Runnable { current.get()?.let { requestWork(it); requestReport(it); requestLocalSync(it) } }, 600, 600) }
    init { host.onLocalReload(Runnable { coldStart?.republish() }, Runnable { current.get()?.let(::requestLocalSync) }) }

    /** The Engine selected other extension code; this process keeps what it loaded until the server restarts. */
    fun restartPending(): Boolean = current.get()?.progress?.get()?.state == RESTART_REQUIRED

    @Synchronized fun linked(owner: Long, sessionId: String) {
        if (closed) return
        InstallationProtocol.session(sessionId)
        if (current.get()?.let { it.owner == owner && it.id == sessionId } == true) return
        work.cancel(); reporting.cancel(); localSync.cancel()
        val session = Session(owner, sessionId)
        current.set(session)
        coldStart?.sessionOpened()
        requestWork(session)
    }
    @Synchronized fun disconnected(owner: Long) {
        if (current.get()?.owner != owner) return
        current.set(null); work.cancel(); reporting.cancel(); localSync.cancel()
        coldStart?.sessionClosed()
    }
    /** Explicit unlink differs from transient connectivity loss: retire this machine's gameplay ownership. */
    @Synchronized fun unlink() {
        current.set(null); work.cancel(); reporting.cancel(); localSync.cancel()
        coldStart?.reset()
        host.retireInstallation()
    }
    private fun owns(session: Session) = !closed && current.get() === session
    @Synchronized private fun requestWork(session: Session) {
        if (!owns(session)) return
        work.submit(session) {
            try { reconcile(session) }
            catch (failure: Exception) { if (owns(session)) {
                // Code already staged for the restart stays staged: a failed poll (a 5xx, a timeout) says nothing about
                // it, and blocking here would drop the mark the next cold start waits on (ADR-0121, 2026-09-29).
                session.progress.get()?.takeIf { it.state != RESTART_REQUIRED }?.let { block(session, it.desired, "activation_failed") }
                // Report only types/status and our own call sites; exception messages can carry URLs or extension data.
                val causes = generateSequence<Throwable>(failure) { it.cause }.take(8).toList()
                val details = causes.joinToString(" -> ") { cause ->
                    cause.javaClass.simpleName + (if (cause is InstallationHttpException) "(${cause.status})" else "")
                }
                val site = causes.last().stackTrace.firstOrNull { it.className.startsWith("com.apeyron.theatron.") }
                plugin.logger.warning("[Extensions] Installation reconciliation failed: $details at $site; retrying on the next poll")
            } }
        }
    }
    @Synchronized private fun requestReport(session: Session) {
        if (!owns(session)) return
        reporting.submit(session) {
            try {
                val progress = session.progress.get() ?: return@submit
                val api = session.api.get() ?: return@submit
                val snapshot = onMain(session) { host.installationSnapshot() }
                if (!owns(session) || session.progress.get()?.desired?.lockDigest != progress.desired.lockDigest) return@submit
                session.reports.send(InstallationObservations.semantic(session.id, progress, snapshot)) { body ->
                    if (!owns(session)) throw CancellationException()
                    api.report(body)
                }
            } catch (_: Exception) { /* Retain an uncertain body; the next report rechecks health before retrying. */ }
        }
    }
    /** What this server found in its local folder, whenever it changes; the Engine learns it and grants nothing for it. */
    @Synchronized private fun requestLocalSync(session: Session) {
        if (!owns(session)) return
        localSync.submit(session, coalesce = true) {
            var digest: String? = null
            try {
                val api = session.api.get() ?: return@submit
                val snapshot = onMain(session) { host.installationSnapshot() }
                val body = LocalExtensionReport.body(session.id, snapshot)
                digest = MessageDigest.getInstance("SHA-256").digest(body.toString().toByteArray()).toHexString()
                if (!owns(session) || session.localDigest == digest) return@submit
                api.syncLocal(body)
                session.localDigest = digest
            } catch (failure: InstallationHttpException) {
                if (failure.status in 400..499 && session.localRefused != digest) {
                    session.localRefused = digest
                    plugin.logger.warning("[Extensions] The Engine refused this server's local extension report (${failure.status})")
                }
            } catch (_: Exception) { /* The next tick sends it again. */ }
        }
    }
    private fun setProgress(session: Session, desired: DesiredInstallation, state: String, reason: String) {
        if (!owns(session)) throw CancellationException()
        session.progress.set(InstallationProgress(desired, state, reason))
        requestReport(session)
    }
    /** [desired] loads at the next restart; that cold start must wait for it instead of reloading the recorded code. */
    private fun awaitRestart(session: Session, desired: DesiredInstallation) {
        coldStart?.markReplaced(desired)
        setProgress(session, desired, RESTART_REQUIRED, RESTART_REQUIRED)
    }

    /** A blocked answer or acquisition: reported to the Engine, and local admission need not wait for this session. */
    private fun block(session: Session, desired: DesiredInstallation, reason: String) {
        coldStart?.installerBlocked()
        setProgress(session, desired, "blocked", reason)
    }
    private fun api(session: Session): InstallationHttp {
        session.api.get()?.let { return it }
        val installation = identity.get().orElseThrow { IllegalStateException("Missing installation identity") }
        if (!owns(session)) throw CancellationException()
        if (installationOwner != null && installationOwner != installation.installationId()) onMain(session) { host.retireInstallation() }
        installationOwner = installation.installationId()
        return InstallationHttp(http, engineUrl.get(), installation.serverToken(), InstallationIdentityStore.proofSigner(installation),
            session.id, localDevelopment.asBoolean || InstallationHttp.isLoopbackEngine(engineUrl.get())).also { session.api.set(it) }
    }

    private fun reconcile(session: Session) {
        val api = api(session)
        requestLocalSync(session)
        val owner = checkNotNull(installationOwner) { "api() records the installation it answers for" }
        val response = api.desired()
        if (!owns(session)) return
        val desired = response.desired
        // The Engine's answer has the final word over code a cold start admitted from local state (ADR-0121).
        coldStart?.answered(desired, response.blockedReason)
        if (desired == null) {
            session.progress.set(null)
            onMain(session) { cancelOwnActivation() }
            return
        }
        if (response.blockedReason != null) {
            onMain(session) { cancelOwnActivation() }
            block(session, desired, if (response.blockedReason == "target_mismatch") "verification_failed" else "artifact_unavailable")
            return
        }
        val changed = session.progress.get()?.desired?.lockDigest != desired.lockDigest
        if (changed) {
            onMain(session) { cancelOwnActivation() }
            session.prepared = null
            setProgress(session, desired, "preparing", "none")
        }
        val snapshot = onMain(session) { host.installationSnapshot() }
        if (snapshot.restartRequired() && session.progress.get()?.let { it.state == "blocked" && it.reason == "activation_failed" } == true) return
        val sameCode = runs(snapshot, desired)
        val contractsReady = desired.modules.all { pin -> snapshot.contracts().any { it.serves(pin.id, pin.version) } }
        if (snapshot.active() && sameCode && contractsReady && !snapshot.restartRequired()) {
            coldStart?.confirmed(owner, desired)
            setProgress(session, desired, "ready", "none")
            return
        }
        // A desired code selection is not a gameplay publication. Keep the current programs
        // while preparing replacement code; actual provider loss still revokes the host itself.
        // Never overlap this installer's provider batches. An earlier accepted batch can finish
        // staging, but its result cannot authorize a newer desired generation's activation.
        if (session.provisioningDigest != desired.lockDigest) {
            if (session.provisioning?.isDone == false) return
            session.provisioning = null
            session.provisioningDigest = desired.lockDigest
        }
        if (session.provisioning == null) {
            val notice = api.distribution(desired)
            session.provisioning = onMain(session) { provision.apply(session.owner, notice) }
            session.provisioning!!.whenComplete { _, _ -> requestWork(session) }
        }
        if (!session.provisioning!!.isDone) return
        val outcome = session.provisioning!!.join()
        if (outcome == DistributionOutcome.BLOCKED) {
            session.provisioning = null
            block(session, desired, "missing_module")
            return
        }
        if (session.prepared == null) {
            setProgress(session, desired, "preparing", "none")
            try { session.prepared = artifacts.acquire(api, desired, coldStart?.retained().orEmpty()) { owns(session) } }
            catch (_: Exception) {
                block(session, desired, "verification_failed")
                return
            }
        }
        val codeChanged = snapshot.artifacts().isNotEmpty() && !sameCode
        if (outcome == DistributionOutcome.RESTART_REQUIRED || snapshot.restartRequired() || codeChanged) {
            awaitRestart(session, desired)
            return
        }
        val live = onMain(session) { host.installationSnapshot() }
        if (!desired.modules.all { pin -> live.contracts().any { it.serves(pin.id, pin.version) } }) {
            session.provisioning = null
            block(session, desired, "missing_module")
            return
        }
        // A long download must not turn a once-current lock into permission to activate now.
        val latest = api.desired()
        if (latest.blockedReason != null || latest.desired?.generation != desired.generation || latest.desired.lockDigest != desired.lockDigest) return
        activate(session, desired, owner, adopted = false)
    }

    /**
     * One activation at a time on the host. A cold start already activating is awaited and its result adopted, never
     * superseded (which would report a spurious `activation_failed`); code it loaded meanwhile is re-read here.
     */
    private fun activate(session: Session, desired: DesiredInstallation, owner: String, adopted: Boolean) {
        val step = onMain(session) {
            val live = host.installationSnapshot()
            val cold = coldStart?.activation()
            when {
                cold != null -> Activation.Adopt(cold)
                live.active() && runs(live, desired) && !live.restartRequired() -> Activation.Running
                live.artifacts().isNotEmpty() && !runs(live, desired) -> Activation.Restart
                else -> Activation.Started(host.activateNext(session.prepared!!, BooleanSupplier { owns(session) }))
            }
        }
        when (step) {
            is Activation.Adopt -> {
                // Its outcome is read back from the host; if the cold start failed, this installer activates itself.
                try { step.pending.get(30, TimeUnit.SECONDS) } catch (_: Exception) { }
                if (!adopted && owns(session)) activate(session, desired, owner, adopted = true)
            }
            Activation.Running -> {
                coldStart?.confirmed(owner, desired)
                setProgress(session, desired, "ready", "none")
            }
            Activation.Restart -> awaitRestart(session, desired)
            is Activation.Started -> {
                step.generation.get(30, TimeUnit.SECONDS)
                if (owns(session)) coldStart?.admitted(owner, desired, session.prepared!!)
                setProgress(session, desired, "ready", "none")
            }
        }
    }

    /** The host's admitted artifacts are exactly [desired]'s pins. */
    private fun runs(snapshot: ExtensionCoordinator.InstallationSnapshot, desired: DesiredInstallation) =
        snapshot.artifacts().size == desired.releases.size && desired.releases.all { pin -> snapshot.artifacts().any {
            it.id() == pin.extensionId && it.version() == pin.version && it.artifactSha256() == pin.artifactSha256 && it.manifestSha256() == pin.manifestSha256
        } }

    /** Server thread: cancels this installer's activation, never a cold start's activation of the recorded code. */
    private fun cancelOwnActivation() { if (coldStart?.activation() == null) host.cancelPendingActivation() }

    private fun <T> onMain(session: Session, action: () -> T): T {
        val result = CompletableFuture<T>()
        Bukkit.getScheduler().runTask(plugin, Runnable {
            if (!owns(session) || result.isDone) { result.cancel(false); return@Runnable }
            try { result.complete(action()) } catch (failure: Throwable) { result.completeExceptionally(failure) }
        })
        try { return result.get(10, TimeUnit.SECONDS) }
        finally { if (!result.isDone) result.cancel(false) }
    }
    @Synchronized override fun close() {
        if (closed) return
        closed = true; current.set(null); coldStart?.sessionClosed()
        timer.cancel(); work.close(); reporting.close(); localSync.close(); http.shutdownNow(); httpWorkers.shutdownNow()
    }
}
