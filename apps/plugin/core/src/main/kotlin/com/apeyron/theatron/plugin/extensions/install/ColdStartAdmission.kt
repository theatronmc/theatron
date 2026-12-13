package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.standard.PublicationWire
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator
import com.apeyron.theatron.plugin.extensions.publication.ExtensionGraphMaterializer
import com.apeyron.theatron.plugin.runtime.ActivationResult
import com.apeyron.theatron.plugin.runtime.InstallationIdentity
import com.apeyron.theatron.plugin.runtime.OpenedDeploymentEnvelope
import com.apeyron.theatron.plugin.runtime.ProtectedRuntimeSession
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshotReader
import com.google.gson.JsonObject
import org.bukkit.Bukkit
import org.bukkit.plugin.java.JavaPlugin
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.Optional
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.function.BooleanSupplier
import java.util.function.Supplier
import java.util.logging.Level

/**
 * Local-first cold start (ADR-0121). A verified restore whose snapshot binds Extension graphs may
 * admit, from cached bytes, exactly the code set the Engine last admitted on this installation.
 * A reachable Engine gets a bounded chance to answer first, and its answer has the final word.
 */
class ColdStartAdmission internal constructor(
    private val plugin: JavaPlugin,
    private val host: ExtensionCoordinator,
    private val store: AdmittedInstallationStore,
    private val cache: Path,
    private val identity: Supplier<Optional<InstallationIdentity>>,
    private val platform: HostPlatform,
    private val grace: Duration,
    private val clock: Clock,
    private val sessionWait: Duration = SESSION_WAIT,
    private val supersededWait: Duration = SUPERSEDED_WAIT,
    private val linkConnecting: BooleanSupplier = BooleanSupplier { false },
) : ProtectedRuntimeSession.RestoreAdmission {
    constructor(plugin: JavaPlugin, host: ExtensionCoordinator, runtimeDirectory: Path,
        identity: Supplier<Optional<InstallationIdentity>>, target: String, javaRelease: Int, linkConnecting: BooleanSupplier) : this(
        plugin, host, AdmittedInstallationStore(runtimeDirectory.resolve(RECORD)), cacheDirectory(plugin), identity,
        HostPlatform(target, javaRelease), BOOT_GRACE, Clock.systemUTC(), linkConnecting = linkConnecting)

    private class Offline(val record: AdmittedInstallation, val generation: RuntimeGeneration)

    /** How one admission attempt met the host on the server thread. */
    private sealed interface Start {
        object Superseded : Start
        object Running : Start
        object Busy : Start
        class Started(val admitted: CompletableFuture<Offline?>) : Start
    }

    // The boot waits count from the link's start ([linkStarting]), which the kernel makes together with the first restore
    // once every module has loaded. Counting from onEnable let a slow boot spend the grace before the link even started.
    // A restore attempted before any link start (none configured yet) anchors the wait itself.
    @Volatile private var started: Instant? = null
    @Volatile private var sessionOpen = false
    @Volatile private var refused = false
    @Volatile private var selected: DesiredInstallation? = null
    // The Engine answered, but with nothing its installer can activate here (blocked answer, failed acquisition).
    @Volatile private var installerStuck = false
    @Volatile private var offline: Offline? = null
    @Volatile private var stopped: String? = null
    @Volatile private var refusalUnsaved = false
    @Volatile private var lastReason: String? = null
    @Volatile private var lastNote: String? = null
    @Volatile private var confirmedKey: String? = null
    @Volatile private var restoreAgain = Runnable { }
    @Volatile private var activating: CompletableFuture<Offline?>? = null

    override fun prepare(envelope: OpenedDeploymentEnvelope, owner: BooleanSupplier): Optional<ActivationResult> {
        val locks = RuntimeSnapshotReader(platform.target).read(envelope).resources()
            .filter { it.kind() == ExtensionGraphMaterializer.LOCK_KIND }
        // A snapshot without graphs needs no code; a malformed lock is the graph materializer's failure to report.
        if (locks.size != 1) return Optional.empty()
        val lock = try { PublicationWire.read(locks.single().body(), PublicationWire.Kind.PUBLICATION_LOCK) }
            catch (_: IllegalArgumentException) { return Optional.empty() }
        val dependencies = lock.getAsJsonObject("dependencyLock")
        if (dependencies.getAsJsonArray("releases").isEmpty) return Optional.empty()
        return admit(dependencies, owner)
    }

    override fun attach(restoreAgain: Runnable) { this.restoreAgain = restoreAgain }

    /** Applies the active publication again, e.g. after a local reload changed code its graphs use. */
    internal fun republish() = restoreAgain.run()

    /** [signed] is the dependency lock inside the verified deployment; nothing outside it can be admitted. */
    internal fun admit(signed: JsonObject, owner: BooleanSupplier): Optional<ActivationResult> =
        // A busy server thread delays admission; it must not end the restore, which the retry queue drops on failure.
        try { decide(signed, owner) } catch (_: TimeoutException) { defer("the server thread did not answer in time") }

    private fun decide(signed: JsonObject, owner: BooleanSupplier): Optional<ActivationResult> {
        if (started == null) started = clock.instant()
        // Code already runs (restored earlier, or activated by the installer): the restore continues on it.
        if (onMain { host.installationSnapshot().active() }) return Optional.empty()
        if (refused) return defer("the Engine no longer admits this server's extensions")
        val record = try { store.read() } catch (_: Exception) { return defer("the local admission record is unreadable") }
        val engine = selected
        val engineAdmitsRecord = engine != null && record != null && record.sameCode(engine.target, engine.releases)
        // Unless the Engine selected exactly the recorded code, it gets a bounded chance to deliver first.
        if (!engineAdmitsRecord) waitForEngine(record)?.let { return it }
        if (record == null) return defer("no local admission record")
        if (!engineAdmitsRecord && record.refusedAt != null) return defer("the Engine withdrew this admission at ${record.refusedAt}")
        if (record.installationId != identity.get().map { it.installationId() }.orElse(null)) return defer("the local admission belongs to another installation")
        // The record only carries envelopes: its pins must equal the lock the Engine signed into this deployment.
        val signedPins = try { InstallationProtocol.releases(signed) to signed.text("target") } catch (_: Exception) { return Optional.empty() }
        if (!record.sameCode(signedPins.second, signedPins.first)) return defer("the local admission differs from the signed deployment's lock")
        val requests = record.releases.map { admitted ->
            val path = cache.resolve("${admitted.pin.artifactSha256}.jar")
            if (!Files.isRegularFile(path, NOFOLLOW_LINKS)) return defer("cached artifact ${admitted.pin.extensionId} is missing")
            ArtifactRequest(path, admitted.release.deepCopy()).also { request ->
                try { ArtifactVerifier.verify(request, platform) }
                catch (_: Exception) { return defer("cached artifact ${admitted.pin.extensionId} does not match its admitted digest") }
            }
        }
        val start = when (val step = onMain { start(record, requests, owner) }) {
            Start.Superseded -> return defer("local admission was superseded")
            Start.Running -> return Optional.empty()
            Start.Busy -> return defer("the installer is activating the Engine's code", Level.INFO)
            is Start.Started -> step
        }
        val admitted = try { start.admitted.get(30, TimeUnit.SECONDS) }
            catch (_: TimeoutException) { return defer("local admission is still activating", Level.INFO) }
            catch (failure: Exception) {
                val root = generateSequence<Throwable>(failure) { it.cause }.last()
                return defer("local admission failed (${root.javaClass.simpleName}: ${root.message})")
            }
        if (admitted == null || offline !== admitted) return defer("local admission was superseded")
        lastReason = null; stopped = null
        plugin.logger.info("[Extensions] Admitted ${record.releases.size} cached extension(s) from local admission (${describe(record)})")
        return Optional.empty()
    }

    /** Why admission still leaves the Engine time to answer, or null once local state may be trusted. */
    private fun waitForEngine(record: AdmittedInstallation?): Optional<ActivationResult>? {
        // The Engine answered with other code its installer can still deliver: admitting the record now would pin this
        // process to superseded code, which the installer can only replace after a restart that repeats the same race.
        if (sessionOpen && !installerStuck && selected != null) {
            return defer("the Engine selected other code; its installer activates it", Level.INFO)
        }
        val elapsed = Duration.between(started ?: clock.instant(), clock.instant())
        // A link still connecting is an Engine that has not answered yet, not an unreachable one.
        val engineMayAnswer = sessionOpen || linkConnecting.asBoolean
        // A record the Engine already replaced before the last shutdown is the code a restart exists to leave: a slow
        // link must not reload it and force yet another restart. Only a longer outage lets it run, as offline.
        if (record?.supersededBy != null && !installerStuck && elapsed < supersededWait) {
            return defer("the Engine replaced this code before the restart; waiting for its installer", Level.INFO)
        }
        if (elapsed < grace) return defer("waiting for the Engine before admitting cached code", Level.INFO)
        if (engineMayAnswer && !installerStuck && elapsed < grace + sessionWait) {
            return defer(if (sessionOpen) "waiting for the Engine's installer before admitting cached code"
                else "waiting for the link to reach the Engine before admitting cached code", Level.INFO)
        }
        return null
    }

    /** Server thread: one activation at a time, so the installer and this path never supersede each other. */
    private fun start(record: AdmittedInstallation, requests: List<ArtifactRequest>, owner: BooleanSupplier): Start {
        if (refused || !owner.asBoolean) return Start.Superseded
        if (host.installationSnapshot().active()) return Start.Running
        if (host.activationPending()) return Start.Busy
        // Completes on the server thread, ordered with enforce(): a refusal that won the race retires it here.
        val admitted = host.activateNext(requests, BooleanSupplier { owner.asBoolean && !refused }).thenApply { generation ->
            if (refused) { host.retireInstallation(); null } else Offline(record, generation).also { offline = it }
        }
        activating = admitted
        admitted.whenComplete { _, _ -> if (activating === admitted) activating = null }
        return Start.Started(admitted)
    }

    override fun restoredLine(): String =
        offline?.let { "Protected runtime restored offline from local admission (${describe(it.record)})" } ?: "Protected runtime restored"

    /** The operator line for `/theatron status`, or null while nothing runs on local trust. */
    fun statusLine(): String? {
        stopped?.let { return it + if (refusalUnsaved) " (not saved: a restart without the Engine admits it again)" else "" }
        val current = offline ?: return null
        val other = selected?.let { !current.record.sameCode(it.target, it.releases) } == true
        return "restored offline from local admission (${describe(current.record)})" +
            if (other) "; the Engine selected other code, restart to apply it" else ""
    }

    /** The Engine refused this server itself (deactivated); stops code admitted from local state only. */
    fun installationRefused() = refuse("this server is deactivated in Theatron")

    internal fun sessionOpened() { sessionOpen = true }
    internal fun sessionClosed() { sessionOpen = false }
    internal fun reset() {
        sessionOpen = false; refused = false; selected = null; installerStuck = false; offline = null; stopped = null; started = null
        refusalUnsaved = false; lastReason = null; lastNote = null; confirmedKey = null; activating = null
    }

    /** Cache names kept beyond the desired set, so staging replacement code never evicts the admitted code. */
    internal fun retained(): Set<String> = readRecord()?.releases?.map { "${it.pin.artifactSha256}.jar" }?.toSet().orEmpty()

    /** Server thread: this path's activation in flight, which the installer adopts instead of superseding. */
    internal fun activation(): CompletableFuture<*>? = activating?.takeUnless { it.isDone }

    /**
     * The Engine's answer, before the installer acts on it. Only no desired installation or `release_unavailable` for
     * exactly the admitted code revokes it; that reason names no release, so any other blocked answer stops nothing.
     */
    internal fun answered(desired: DesiredInstallation?, blockedReason: String?) {
        when {
            desired == null -> refuse("the Engine selects no extensions for this server")
            blockedReason == null -> {
                refused = false; installerStuck = false; selected = desired
                if (readRecord()?.sameCode(desired.target, desired.releases) == true) clearReplacedMark()
            }
            blockedReason == RELEASE_UNAVAILABLE && admittedHere(desired) -> refuse("the Engine withdrew an extension this server runs ($blockedReason)")
            else -> {
                selected = null; installerStuck = true
                note("The Engine blocked a selection that is not a withdrawal of the code admitted here ($blockedReason); that code keeps running")
            }
        }
    }

    /** The kernel is starting the link: the boot waits for the Engine's answer count from now. */
    fun linkStarting() { started = clock.instant() }

    /**
     * Persists that the installer staged [desired] for the next restart, so that cold start waits for it instead of
     * reloading the recorded code. Written only when it changes; code equal to the record marks nothing.
     */
    internal fun markReplaced(desired: DesiredInstallation) {
        val record = readRecord() ?: return
        if (record.sameCode(desired.target, desired.releases) || record.supersededBy == desired.lockDigest) return
        write(record.copy(supersededBy = desired.lockDigest))
    }

    private fun clearReplacedMark() {
        val record = readRecord() ?: return
        if (record.supersededBy != null) write(record.copy(supersededBy = null))
    }

    /**
     * The installer cannot deliver the Engine's current answer here; local admission need not wait for it, and neither
     * should the next cold start.
     */
    internal fun installerBlocked() { installerStuck = true; clearReplacedMark() }

    /** After the host activated [desired] online: this becomes the admission a later cold start may repeat. */
    internal fun admitted(installationId: String, desired: DesiredInstallation, requests: List<ArtifactRequest>) {
        val releases = desired.releases.map { pin ->
            AdmittedRelease(pin, requests.first { it.admittedRelease["artifactSha256"].asString == pin.artifactSha256 }.admittedRelease.deepCopy())
        }
        write(AdmittedInstallation(installationId, desired.target, desired.generation, desired.lockDigest, clock.instant(), releases))
        refused = false; installerStuck = false; offline = null; stopped = null; refusalUnsaved = false; confirmedKey = key(desired)
    }

    /** The host already runs exactly [desired]: the Engine re-admits it, including code admitted offline. */
    internal fun confirmed(installationId: String, desired: DesiredInstallation) {
        offline = null; stopped = null
        if (confirmedKey == key(desired)) return
        val record = readRecord() ?: return
        if (record.installationId != installationId || !record.sameCode(desired.target, desired.releases)) return
        write(record.copy(generation = desired.generation, lockDigest = desired.lockDigest, admittedAt = clock.instant(), refusedAt = null,
            supersededBy = null))
        confirmedKey = key(desired)
    }

    /** Persisted for any record so no later offline cold start repeats it; only a locally admitted generation stops. */
    internal fun refuse(reason: String) {
        refused = true; selected = null; confirmedKey = null
        // An unreadable record already defers every cold start, so only a failed write leaves the refusal unsaved.
        refusalUnsaved = try {
            val record = store.read()
            record != null && record.refusedAt == null && !write(record.copy(refusedAt = clock.instant()))
        } catch (_: Exception) { false }
        try { Bukkit.getScheduler().runTask(plugin, Runnable { enforce(reason) }) }
        catch (_: RuntimeException) { /* Shutting down: the host retires everything anyway. */ }
    }

    private fun enforce(reason: String) {
        val current = offline ?: return
        offline = null
        if (host.current().orElse(null) !== current.generation) return
        host.retireInstallation()
        stopped = "local admission stopped: $reason; local data kept"
        plugin.logger.warning("[Extensions] Locally admitted extensions stopped: $reason. Worlds, journals and module data are untouched.")
        // The restored programs were bound to the retired generation: code re-selected later must bind them anew.
        restoreAgain.run()
    }

    /** Whether [desired] names exactly the code admitted here: the one running offline, else the last recorded. */
    private fun admittedHere(desired: DesiredInstallation): Boolean {
        val code = offline?.record ?: readRecord() ?: return false
        return code.sameCode(desired.target, desired.releases)
    }

    private fun readRecord(): AdmittedInstallation? = try { store.read() } catch (_: Exception) { null }

    private fun write(value: AdmittedInstallation): Boolean =
        try { store.write(value); true }
        catch (failure: Exception) {
            plugin.logger.warning("[Extensions] Could not record the local admission: ${failure.javaClass.simpleName}")
            false
        }

    private fun defer(reason: String, level: Level = Level.WARNING): Optional<ActivationResult> {
        if (reason != lastReason) { lastReason = reason; plugin.logger.log(level, "[Extensions] Local admission deferred: $reason") }
        return Optional.of(ActivationResult.deferred("Local extension admission: $reason"))
    }

    private fun note(message: String) {
        if (message != lastNote) { lastNote = message; plugin.logger.info("[Extensions] $message") }
    }

    private fun describe(record: AdmittedInstallation) = "generation ${record.generation}, admitted at ${record.admittedAt}"
    private fun key(desired: DesiredInstallation) = "${desired.generation}:${desired.lockDigest}"

    private fun <T> onMain(action: () -> T): T {
        if (Bukkit.isPrimaryThread()) return action()
        val result = CompletableFuture<T>()
        Bukkit.getScheduler().runTask(plugin, Runnable {
            if (result.isDone) return@Runnable // Timed out: the caller already deferred, so the step must not run late.
            try { result.complete(action()) } catch (failure: Throwable) { result.completeExceptionally(failure) }
        })
        try { return result.get(10, TimeUnit.SECONDS) }
        catch (failure: ExecutionException) { throw failure.cause ?: failure }
        finally { result.cancel(false) }
    }

    companion object {
        /** How long a cold start leaves admission to a reachable Engine before trusting local state. */
        @JvmField val BOOT_GRACE: Duration = Duration.ofSeconds(10)
        /** How much longer an open installer session may hold admission: one poll period, a slow answer plus a retry. */
        @JvmField val SESSION_WAIT: Duration = Duration.ofSeconds(30)
        /** How long a record the Engine replaced before the restart waits for the installer before running offline. */
        @JvmField val SUPERSEDED_WAIT: Duration = Duration.ofMinutes(2)
        const val RECORD = "extension-admission.json"
        private const val RELEASE_UNAVAILABLE = "release_unavailable"
        @JvmStatic fun cacheDirectory(plugin: JavaPlugin): Path = plugin.dataFolder.toPath().resolve("extensions/cache")
    }
}
