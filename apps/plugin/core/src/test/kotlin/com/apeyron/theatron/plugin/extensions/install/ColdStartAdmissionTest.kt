package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.api.MainThread
import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.audience.AudienceExtensionContract
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.BuildIdentity
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator
import com.apeyron.theatron.plugin.extensions.publication.ExtensionGraphMaterializer
import com.apeyron.theatron.plugin.link.Frames
import com.apeyron.theatron.plugin.link.GatewayContract
import com.apeyron.theatron.plugin.link.LinkTestHooks
import com.apeyron.theatron.plugin.link.TheatronHttp
import com.apeyron.theatron.plugin.module.ModuleManager
import com.apeyron.theatron.plugin.runtime.ActivationResult
import com.apeyron.theatron.plugin.runtime.ActivationStatus
import com.apeyron.theatron.plugin.runtime.InstallationIdentity
import com.apeyron.theatron.plugin.runtime.MainThreadRuntimeAtomicTransition
import com.apeyron.theatron.plugin.runtime.OpenedDeploymentEnvelope
import com.apeyron.theatron.plugin.runtime.ProtectedRuntimeSession
import com.apeyron.theatron.plugin.runtime.RuntimeActivationCoordinator
import com.apeyron.theatron.plugin.runtime.RuntimeDeployment
import com.apeyron.theatron.plugin.runtime.RuntimeDeploymentStatus
import com.apeyron.theatron.plugin.runtime.RuntimeIoExecutor
import com.apeyron.theatron.plugin.runtime.RuntimePresentation
import com.apeyron.theatron.plugin.runtime.RuntimeSnapshotReader
import com.apeyron.theatron.plugin.runtime.RuntimeStore
import com.apeyron.theatron.plugin.runtime.SealedRuntimeFixture
import com.apeyron.theatron.plugin.runtime.VerifiedDeploymentEnvelope
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.bukkit.Bukkit
import org.bukkit.plugin.java.JavaPlugin
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.mockbukkit.mockbukkit.MockBukkit
import org.mockbukkit.mockbukkit.ServerMock
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.HexFormat
import java.util.Optional
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.function.BiConsumer
import java.util.function.BooleanSupplier
import java.util.function.Consumer
import java.util.function.Supplier
import java.util.logging.Handler
import java.util.logging.LogRecord
import java.util.logging.Logger
import java.util.zip.ZipFile

/** Cold start with the Engine away: the verified deployment, the recorded lock and cached bytes, nothing else. */
internal class ColdStartAdmissionTest {
    @TempDir lateinit var temp: Path
    private lateinit var paper: ServerMock
    private lateinit var plugin: JavaPlugin
    private lateinit var modules: ModuleManager
    private lateinit var host: ExtensionCoordinator
    private lateinit var admissions: AdmittedInstallationStore
    private val joins = CopyOnWriteArrayList<BiConsumer<UUID, String>>()
    private val messages = CopyOnWriteArrayList<String>()
    private val logs = CopyOnWriteArrayList<String>()
    private val frames = CopyOnWriteArrayList<String>()
    private val closing = CopyOnWriteArrayList<AutoCloseable>()
    private val runtimeIo by lazy { RuntimeIoExecutor("cold-start-test-io", 4).also { closing.add(it) } }
    private val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
    private val sha = release["artifactSha256"].asString
    private val manifest = ZipFile(System.getProperty("theatron.exampleJar")).use { zip ->
        JsonParser.parseReader(zip.getInputStream(zip.getEntry("extension.json")).reader()).asJsonObject
    }
    private val pin = ReleasePin(RELEASE, release.getAsJsonObject("extension")["id"].asString,
        release.getAsJsonObject("extension")["version"].asString, release["manifestSha256"].asString, sha)
    @Volatile private var now = Instant.parse("2026-09-12T10:00:00Z")
    private val clock = object : Clock() {
        override fun getZone(): ZoneId = ZoneOffset.UTC
        override fun withZone(zone: ZoneId): Clock = this
        override fun instant(): Instant = now
    }
    private val mainThread = object : MainThread {
        override fun execute(task: Runnable) { if (Bukkit.isPrimaryThread()) task.run() else Bukkit.getScheduler().runTask(plugin, task) }
        override fun later(delayTicks: Long, task: Runnable): Registration = throw UnsupportedOperationException()
        override fun repeating(delayTicks: Long, periodTicks: Long, task: Runnable): Registration = throw UnsupportedOperationException()
    }
    private val cache get() = temp.resolve("cache")
    private val database get() = temp.resolve("runtime/runtime.sqlite")

    @BeforeEach fun start() {
        paper = MockBukkit.mock()
        plugin = MockBukkit.createMockPlugin("Theatron")
        plugin.logger.addHandler(object : Handler() {
            override fun publish(record: LogRecord) { logs.add(record.message) }
            override fun flush() = Unit
            override fun close() = Unit
        })
        modules = ModuleManager(plugin) { }
        modules.provideCapability(FlowExtensionContract.CAPABILITY, object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>): Registration { joins.add(listener); return Registration { joins.remove(listener) } }
            override fun message(playerId: UUID, message: String) { messages.add(message) }
        })
        modules.provideCapability(AudienceExtensionContract.CAPABILITY, AudienceExtensionContract { _, message -> messages.add(message); Registration { } })
        host = ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease())
        admissions = AdmittedInstallationStore(temp.resolve("runtime").resolve(ColdStartAdmission.RECORD))
        Files.createDirectories(cache)
        Files.copy(Path.of(System.getProperty("theatron.exampleJar")), cache.resolve("$sha.jar"))
    }
    @AfterEach fun stop() { closing.reversed().forEach { it.close() }; host.close(); modules.close(); MockBukkit.unmock() }

    @Test fun aColdStartWithoutTheEngineAdmitsTheRecordedCodeAndRestoresTheSignedDeployment() {
        record()
        val admission = admission()
        val opened = snapshot("restored", "Restored offline")
        val restored = offMain { RuntimeStore.open(database).use { store ->
            stage(store, opened, activate = true)
            assertTrue(admission.prepare(opened, BooleanSupplier { true }).isEmpty)
            coordinator(store).restoreActive(opened)
        } }
        assertTrue(restored.ok(), restored.message())
        assertTrue(host.installationSnapshot().active())
        assertEquals(listOf(sha), host.installationSnapshot().artifacts().map { it.artifactSha256() })
        emitJoin(); assertEquals(listOf("Restored offline"), messages)
        assertEquals("Protected runtime restored offline from local admission (generation 7, admitted at $ADMITTED)", admission.restoredLine())
        assertEquals("restored offline from local admission (generation 7, admitted at $ADMITTED)", admission.statusLine())
    }

    @Test fun aNewerPublicationActivatesOverTheOfflineGenerationWithoutAdmittingAgain() {
        record()
        val admission = admission()
        val first = snapshot("restored", "First")
        val next = snapshot("next", "Newer")
        offMain { RuntimeStore.open(database).use { store ->
            stage(store, first, activate = true)
            assertTrue(admission.prepare(first, BooleanSupplier { true }).isEmpty)
            assertTrue(coordinator(store).restoreActive(first).ok())
        } }
        val generation = host.current().orElseThrow()
        val activated = offMain { RuntimeStore.open(database).use { store ->
            stage(store, next, activate = false)
            coordinator(store).activate("next", next)
        } }
        assertTrue(activated.ok(), activated.message())
        assertSame(generation, host.current().orElseThrow())
        emitJoin(); assertEquals(listOf("Newer"), messages)
    }

    @Test fun aPublicationBuiltForOtherExtensionCodeFailsNamingTheDifferenceAndTheRestart() {
        record()
        val admission = admission()
        val first = snapshot("restored", "First")
        val other = snapshot("other", "Built for other code", artifact = "0".repeat(64))
        offMain { RuntimeStore.open(database).use { store ->
            stage(store, first, activate = true)
            assertTrue(admission.prepare(first, BooleanSupplier { true }).isEmpty)
            assertTrue(coordinator(store).restoreActive(first).ok())
        } }
        val failures = CopyOnWriteArrayList<LogRecord>()
        val console = Logger.getAnonymousLogger().apply {
            useParentHandlers = false
            addHandler(object : Handler() {
                override fun publish(record: LogRecord) { failures.add(record) }
                override fun flush() = Unit
                override fun close() = Unit
            })
        }
        val result = offMain { RuntimeStore.open(database).use { store ->
            stage(store, other, activate = false)
            coordinator(store).logFailuresTo(console).activate("other", other)
        } }
        assertEquals("extension-code-mismatch", result.reasonCode())
        assertTrue(failures.single().thrown is com.apeyron.theatron.plugin.runtime.ExtensionCodeMismatchException,
            "The console gets the cause the acknowledgement cannot carry")
        assertTrue(result.message().contains("${pin.extensionId} ${pin.version} runs another build"), result.message())
        assertTrue(result.message().contains("Restart the server"), result.message())
        emitJoin(); assertEquals(listOf("First"), messages, "The running publication is untouched")
    }

    @Test fun anActiveDeploymentRestoredOverOtherCodeAsksForANewPublicationNotARestart() {
        record()
        val admission = admission()
        val first = snapshot("restored", "First")
        val stale = snapshot("stale", "Built for the replaced code", artifact = "0".repeat(64))
        offMain { RuntimeStore.open(database).use { store ->
            stage(store, first, activate = true)
            assertTrue(admission.prepare(first, BooleanSupplier { true }).isEmpty)
            assertTrue(coordinator(store).restoreActive(first).ok())
        } }
        // The restart loaded the selected code; the active deployment was published for the code it replaced.
        val result = offMain { RuntimeStore.open(database).use { store ->
            stage(store, stale, activate = true)
            coordinator(store).restoreActive(stale)
        } }
        assertEquals("extension-code-mismatch", result.reasonCode())
        assertTrue(result.message().contains("${pin.extensionId} ${pin.version} runs another build"), result.message())
        assertTrue(result.message().contains("Publish again"), result.message())
        assertFalse(result.message().contains("Restart"), result.message())
    }

    @Test fun aSnapshotWithoutExtensionGraphsNeedsNoCodeAdmission() {
        record()
        val admission = admission()
        assertTrue(offMain { admission.prepare(snapshot("plain", null), BooleanSupplier { true }) }.isEmpty)
        assertFalse(host.installationSnapshot().active())
        assertTrue(host.installationSnapshot().artifacts().isEmpty())
        assertEquals("Protected runtime restored", admission.restoredLine())
        assertNull(admission.statusLine())
    }

    @Test fun aTamperedCachedArtifactDefersWithItsReasonAndTheRestoreStaysDeferred() {
        record()
        Files.write(cache.resolve("$sha.jar"), byteArrayOf(0), StandardOpenOption.APPEND)
        assertDeferred("does not match its admitted digest", admission())
        val opened = snapshot("restored", "Never")
        val restored = offMain { RuntimeStore.open(database).use { store ->
            stage(store, opened, activate = true)
            coordinator(store).restoreActive(opened)
        } }
        assertEquals(ActivationStatus.DEFERRED, restored.status())
        assertTrue(joins.isEmpty(), "No program subscribes without admitted code")
    }

    @Test fun anAdmissionThatDiffersFromTheSignedLockOrInstallationDefers() {
        record()
        assertDeferred("differs from the signed deployment's lock", admission(), dependencyLock("0".repeat(64)))
        assertDeferred("belongs to another installation", admission(installation = "replacement"))
        record(refusedAt = ADMITTED)
        assertDeferred("the Engine withdrew this admission", admission())
    }

    @Test fun aMissingRecordOrArtifactDefers() {
        assertDeferred("no local admission record", admission())
        record()
        Files.delete(cache.resolve("$sha.jar"))
        assertDeferred("is missing", admission())
    }

    @Test fun theRecordRoundTripsAndRefusesUnsafeContent() {
        record(supersededBy = "f".repeat(64))
        val read = admissions.read()!!
        assertEquals(7, read.generation); assertEquals(ADMITTED, read.admittedAt); assertEquals(pin, read.releases.single().pin)
        assertEquals("f".repeat(64), read.supersededBy)
        val file = temp.resolve("runtime").resolve(ColdStartAdmission.RECORD)
        val json = JsonParser.parseString(Files.readString(file)).asJsonObject
        json.getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", "../../escape")
        Files.writeString(file, json.toString())
        assertThrows(IllegalArgumentException::class.java) { admissions.read() }
        assertDeferred("unreadable", admission())
    }

    @Test fun aReachableEngineKeepsAdmissionUntilItAnswersOrTheGraceEnds() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        assertDeferred("waiting for the Engine", admission)
        admission.sessionOpened()
        now = now.plusSeconds(30)
        assertDeferred("waiting for the Engine's installer", admission)
        admission.answered(recorded(8), null)
        assertTrue(admit(admission).isEmpty)
        assertTrue(host.installationSnapshot().active(), "The Engine selecting the recorded code lets the cache serve it")
        admission.sessionClosed()
    }

    @Test fun withoutASessionTheGraceAloneBoundsTheWait() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        now = now.plusSeconds(9)
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        now = now.plusSeconds(1)
        assertTrue(admit(admission).isEmpty)
        assertTrue(host.installationSnapshot().active())
    }

    @Test fun anOpenInstallerSessionHoldsAdmissionOnlyForTheBoundedWait() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        admission.sessionOpened()
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        now = now.plusSeconds(39)
        assertDeferred("waiting for the Engine's installer", admission)
        now = now.plusSeconds(1)
        assertTrue(admit(admission).isEmpty, "Grace plus the session wait: a half-available cloud never holds content forever")
        assertTrue(admission.statusLine()!!.startsWith("restored offline from local admission"))
    }

    @Test fun otherCodeTheInstallerCanDeliverIsNeverRacedByTheRecordedCode() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        admission.sessionOpened()
        admission.answered(otherCode(), null)
        assertDeferred("the Engine selected other code", admission)
        now = now.plusSeconds(600)
        assertDeferred("the Engine selected other code", admission)
        assertFalse(host.installationSnapshot().active(), "Superseded code would pin the process until a restart that races again")
        admission.installerBlocked()
        assertTrue(admit(admission).isEmpty, "An installer that cannot deliver releases the recorded code")
    }

    @Test fun theBootGraceStartsAtTheFirstRestoreAttemptNotWhenThePluginEnabled() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        // Worlds, other plugins and every module load between onEnable and the first restore attempt.
        now = now.plusSeconds(60)
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        admission.sessionOpened()
        admission.answered(otherCode(), null)
        now = now.plusSeconds(600)
        assertDeferred("the Engine selected other code", admission)
    }

    @Test fun anEngineAnswerAloneNeverMarksTheRecord() {
        record()
        val admission = admission()
        admission.answered(otherCode(), null)
        assertNull(admissions.read()!!.supersededBy, "Only code the installer staged for the restart marks the record")
        admission.markReplaced(recorded(8))
        assertNull(admissions.read()!!.supersededBy, "The recorded code never replaces itself")
    }

    @Test fun codeStagedForTheRestartMarksTheRecordSoTheNextColdStartWaitsForItsInstaller() {
        record()
        admission().markReplaced(otherCode())
        assertEquals("f".repeat(64), admissions.read()!!.supersededBy)
        // The restart: a fresh process whose link is slower than the grace.
        val restarted = admission(grace = Duration.ofSeconds(10))
        assertDeferred("the Engine replaced this code before the restart", restarted)
        now = now.plusSeconds(90)
        assertDeferred("the Engine replaced this code before the restart", restarted)
        now = now.plusSeconds(30)
        assertTrue(admit(restarted).isEmpty, "An Engine away for the whole wait still gets the recorded code, offline")
        assertTrue(host.installationSnapshot().active())
    }

    @Test fun anInstallerThatCannotDeliverClearsTheMarkAndStopsTheWait() {
        record()
        admission().markReplaced(otherCode())
        val blocked = admission(grace = Duration.ofSeconds(10))
        blocked.sessionOpened()
        blocked.answered(otherCode(), "release_unavailable")
        blocked.installerBlocked()
        assertNull(admissions.read()!!.supersededBy, "An offline boot must not wait for code that can never arrive")
        assertDeferred("waiting for the Engine before admitting cached code", blocked)
        now = now.plusSeconds(10)
        assertTrue(admit(blocked).isEmpty)
    }

    @Test fun theEngineSelectingTheRecordedCodeAgainClearsTheMark() {
        record(supersededBy = "f".repeat(64))
        admission().answered(recorded(8), null)
        assertNull(admissions.read()!!.supersededBy)
    }

    @Test fun aLinkStillConnectingHoldsAdmissionLikeAnOpenSessionWithinTheSameBound() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10), linkConnecting = true)
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        now = now.plusSeconds(39)
        assertDeferred("waiting for the link to reach the Engine", admission)
        now = now.plusSeconds(1)
        assertTrue(admit(admission).isEmpty, "An Engine that never answers still gets the recorded code after the bound")
    }

    @Test fun theWaitCountsFromTheLinkStartAndAnUnlinkResetsIt() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        now = now.plusSeconds(60)
        admission.linkStarting()
        now = now.plusSeconds(9)
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        admission.reset()
        now = now.plusSeconds(5)
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        admission.linkStarting()
        now = now.plusSeconds(10)
        assertTrue(admit(admission).isEmpty)
    }

    @Test fun confirmingTheRecordedCodeClearsTheReplacedMark() {
        record(supersededBy = "f".repeat(64))
        admission().confirmed("installation", recorded(8))
        assertNull(admissions.read()!!.supersededBy)
        assertEquals(8, admissions.read()!!.generation)
    }

    @Test fun anAnswerTheInstallerCannotDeliverStopsHoldingAdmissionAfterTheGrace() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        admission.sessionOpened()
        admission.answered(otherCode(), "release_unavailable")
        assertDeferred("waiting for the Engine before admitting cached code", admission)
        now = now.plusSeconds(10)
        assertTrue(admit(admission).isEmpty, "A blocked newer selection is the ADR's other code: the admitted code runs")
        admission.answered(recorded(8), null)
        admission.installerBlocked()
        assertTrue(admit(admission).isEmpty)
    }

    @Test fun aBlockedAnswerForOtherCodeOrATargetMismatchNeitherStopsNorRefusesTheOfflineCode() {
        record()
        val admission = admission()
        assertTrue(admit(admission).isEmpty)
        val offline = host.current().orElseThrow()
        admission.answered(otherCode(), "release_unavailable")
        admission.answered(recorded(8), "target_mismatch")
        paper.scheduler.performTicks(2)
        assertTrue(offline.active)
        assertNull(admissions.read()!!.refusedAt)
        assertTrue(admission.statusLine()!!.startsWith("restored offline from local admission"))
        admission.answered(recorded(8), "release_unavailable")
        paper.scheduler.performTicks(2)
        assertFalse(offline.active, "A withdrawal naming exactly the admitted code stops it")
        assertNotNull(admissions.read()!!.refusedAt)
    }

    @Test fun deactivationStopsOnlyLocallyAdmittedCodeAndKeepsLocalData() {
        record()
        val admission = admission()
        assertTrue(admit(admission).isEmpty)
        val offline = host.current().orElseThrow()
        admission.installationRefused()
        paper.scheduler.performTicks(2)
        assertFalse(offline.active); assertFalse(host.installationSnapshot().active())
        assertEquals("local admission stopped: this server is deactivated in Theatron; local data kept", admission.statusLine())
        assertEquals(ActivationStatus.DEFERRED, admit(admission).orElseThrow().status())
        assertNotNull(admissions.read()!!.refusedAt)
        assertTrue(Files.exists(cache.resolve("$sha.jar")))
        host.close()
        host = ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease())
        assertDeferred("the Engine withdrew this admission", admission())
    }

    @Test fun aDeactivationCloseOnTheLinkStopsLocallyAdmittedCodeAndAnOutageDoesNot() {
        record()
        val admission = admission()
        assertTrue(admit(admission).isEmpty)
        val offline = host.current().orElseThrow()
        val link = LinkTestHooks.client()
        // The same registration the plugin makes for every link client it builds.
        link.onServerDeactivated { admission.installationRefused() }
        link.start()
        try {
            LinkTestHooks.close(link, GatewayContract.CLOSE_GOING_AWAY)
            LinkTestHooks.close(link, GatewayContract.CLOSE_UNAUTHORIZED)
            paper.scheduler.performTicks(2)
            assertTrue(offline.active, "An outage or an expired token never stops locally admitted code")
            assertNull(admissions.read()!!.refusedAt)
            LinkTestHooks.close(link, GatewayContract.CLOSE_SERVER_INACTIVE)
            paper.scheduler.performTicks(2)
            assertFalse(offline.active)
            assertNotNull(admissions.read()!!.refusedAt)
            assertTrue(admission.statusLine()!!.contains("deactivated"))
        } finally { link.stop() }
    }

    @Test fun aRefusalLeavesAnOnlineAdmittedGenerationRunning() {
        val online = host.activateNext(listOf(request()), BooleanSupplier { true })
        await { online.isDone }
        val admission = admission()
        admission.admitted("installation", DesiredInstallation(3, "e".repeat(64), release["target"].asString, listOf(RELEASE), listOf(pin), listOf()), listOf(request()))
        assertEquals(3, admissions.read()!!.generation)
        admission.refuse("the Engine blocked the selection (release_unavailable)")
        paper.scheduler.performTicks(2)
        assertTrue(online.join().active)
        assertNull(admission.statusLine())
        assertNotNull(admissions.read()!!.refusedAt)
    }

    @Test fun aRefusalDuringAnOfflineActivationRetiresItAndLeavesNothingOnLocalTrust() {
        record()
        val admission = admission()
        val attempt = CompletableFuture.supplyAsync { admission.admit(dependencyLock(), BooleanSupplier { true }) }
        // Tick only until the activation sits between verification and its server-thread stage.
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!host.activationPending() && System.nanoTime() < deadline) { paper.scheduler.performOneTick(); Thread.sleep(2) }
        assertTrue(host.activationPending(), "The offline activation never started")
        admission.refuse("the Engine withdrew an extension this server runs (release_unavailable)")
        await { attempt.isDone }
        paper.scheduler.performTicks(2)
        assertEquals(ActivationStatus.DEFERRED, attempt.join().orElseThrow().status())
        assertFalse(host.installationSnapshot().active())
        assertNull(admission.statusLine(), "Nothing runs, or is reported running, on local trust")
        assertEquals("Protected runtime restored", admission.restoredLine())
    }

    @Test fun anActivationAlreadyInFlightIsNeverSupersededByLocalAdmission() {
        record()
        val admission = admission()
        val installer = host.activateNext(listOf(request()), BooleanSupplier { true })
        // On the server thread, as the installer's own activation hop would be.
        val result = admission.admit(dependencyLock(), BooleanSupplier { true }).orElseThrow()
        assertEquals(ActivationStatus.DEFERRED, result.status())
        assertTrue(result.message().contains("the installer is activating"), result.message())
        await { installer.isDone }
        assertTrue(installer.join().active, "The installer's activation completes instead of being superseded")
        assertTrue(admit(admission).isEmpty)
        assertNull(admission.statusLine(), "The code runs on the Engine's admission, not on local trust")
    }

    @Test fun aRefusedRecordIsAdmittedWhenTheEngineSelectsItAgainAndConfirmationClearsTheRefusal() {
        record(refusedAt = ADMITTED)
        val admission = admission()
        assertDeferred("the Engine withdrew this admission", admission)
        admission.answered(recorded(8), null)
        assertTrue(admit(admission).isEmpty)
        assertTrue(host.installationSnapshot().active())
        admission.confirmed("installation", recorded(8))
        assertNull(admissions.read()!!.refusedAt)
        assertEquals(8, admissions.read()!!.generation)
    }

    @Test fun aDeferredColdStartRestoresThroughTheRealRetryQueueOnceTheGraceEnds() {
        record()
        val admission = admission(grace = Duration.ofSeconds(10))
        val session = sealedSession(admission, "Restored after the grace")
        val restored = session.restoreActive()
        // The log precedes the queue marking the attempt deferred. Wait for the worker to finish it.
        val deferred = runtimeIo.submit({ true }, { false })
        await { deferred.isDone }
        assertTrue(deferred.join())
        assertTrue(logs.any { "waiting for the Engine before admitting cached code" in it })
        assertFalse(restored.isDone)
        assertFalse(host.installationSnapshot().active())
        assertTrue(joins.isEmpty())
        now = now.plusSeconds(10)
        session.retry()
        await { restored.isDone }
        assertTrue(host.installationSnapshot().active())
        emitJoin(); assertEquals(listOf("Restored after the grace"), messages)
    }

    @Test fun aLocalOnlyPublicationRestoresOfflineAndRequalifiesAnExactJarAfterReload() {
        val admission = admission(grace = Duration.ofHours(1))
        val session = sealedSession(admission, "Local offline", localOnly = true)
        val restored = session.restoreActive()
        var reapplied: java.util.concurrent.CompletableFuture<Void>? = null
        host.onLocalReload(Runnable { reapplied = session.restoreAgain() }, Runnable { })
        val folder = plugin.dataFolder.toPath().resolve("extensions/local")
        Files.createDirectories(folder)
        val jar = folder.resolve("welcome.jar")
        val original = cache.resolve("$sha.jar")
        Files.copy(original, jar)

        fun reload() {
            val scan = host.reloadLocal()
            await { scan.isDone }
            scan.join()
        }
        reload()
        await { restored.isDone && joins.isNotEmpty() }
        restored.join()
        assertTrue(host.installationSnapshot().artifacts().isEmpty())
        assertFalse(host.installationSnapshot().active())
        emitJoin()
        assertEquals(listOf("Local offline"), messages)

        messages.clear()
        Files.delete(jar)
        reapplied = null
        reload()
        await { reapplied?.isDone == true && host.installationSnapshot().skippedGraphs().contains("direct:component/story") }
        reapplied!!.join()
        emitJoin()
        assertTrue(messages.isEmpty())

        Files.copy(original, jar)
        reapplied = null
        reload()
        await { reapplied?.isDone == true && joins.isNotEmpty() && host.installationSnapshot().skippedGraphs().isEmpty() }
        reapplied!!.join()
        emitJoin()
        assertEquals(listOf("Local offline"), messages)
    }

    @Test fun aLocalOnlyPublicationWithAnIncorrectJarPinRestoresWithTheGraphHeld() {
        val folder = plugin.dataFolder.toPath().resolve("extensions/local")
        Files.createDirectories(folder)
        Files.copy(cache.resolve("$sha.jar"), folder.resolve("welcome.jar"))
        val scan = host.reloadLocal()
        await { scan.isDone }
        scan.join()

        val session = sealedSession(admission(), "Must stay held", localOnly = true, artifact = "0".repeat(64))
        val restored = session.restoreActive()
        await { restored.isDone }
        restored.join()
        assertEquals(setOf("direct:component/story"), host.installationSnapshot().skippedGraphs())
        assertTrue(logs.any { "local extension example:welcome differs from the published" in it })
        emitJoin()
        assertTrue(messages.isEmpty())
    }

    @Test fun reSelectingTheSameCodeAfterAStopRebindsTheRestoredContentAndNeverAcknowledgesItDead() {
        record()
        val admission = admission()
        val session = sealedSession(admission, "Bound")
        val restored = session.restoreActive()
        await { restored.isDone }
        emitJoin(); assertEquals(listOf("Bound"), messages)
        val offline = host.current().orElseThrow()
        admission.answered(recorded(8), "release_unavailable")
        await { !offline.active }
        messages.clear(); emitJoin()
        assertTrue(messages.isEmpty(), "Stopped code runs nothing")
        frames.clear()
        val stale = session.accept(notice())
        await { stale.isDone }
        assertTrue(frames.none { GatewayContract.DEPLOYMENT_APPLIED in it }, "A delivery whose programs lost their code is never acknowledged applied")
        admission.answered(recorded(9), null)
        session.retry()
        await { messages.clear(); emitJoin(); "Bound" in messages }
        assertNotSame(offline, host.current().orElseThrow())
        frames.clear()
        val again = session.accept(notice())
        await { again.isDone }
        assertTrue(frames.any { GatewayContract.DEPLOYMENT_APPLIED in it }, "Bound again, the same delivery is acknowledged")
    }

    private fun admission(grace: Duration = Duration.ZERO, installation: String = "installation", linkConnecting: Boolean = false) =
        ColdStartAdmission(plugin, host, admissions, cache,
            Supplier { Optional.of(InstallationIdentity(installation, "tenant", "server", "proof", "wrapping", "token", "", "")) },
            HostPlatform(BuildIdentity.target(), BuildIdentity.javaRelease()), grace, clock, linkConnecting = BooleanSupplier { linkConnecting })

    private fun record(refusedAt: Instant? = null, supersededBy: String? = null) = admissions.write(AdmittedInstallation("installation",
        release["target"].asString, 7, "c".repeat(64), ADMITTED, listOf(AdmittedRelease(pin, release.deepCopy())), refusedAt, supersededBy))

    private fun recorded(generation: Int) = DesiredInstallation(generation, "d".repeat(64), release["target"].asString, listOf(RELEASE), listOf(pin), listOf())

    /** A newer selection of the same Extension: another release and artifact. */
    private fun otherCode() = DesiredInstallation(9, "f".repeat(64), release["target"].asString, listOf(OTHER_RELEASE),
        listOf(ReleasePin(OTHER_RELEASE, pin.extensionId, "9.9.9", pin.manifestSha256, "0".repeat(64))), listOf())

    private fun request() = ArtifactRequest(cache.resolve("$sha.jar"), release.deepCopy())

    private fun admit(admission: ColdStartAdmission, lock: JsonObject = dependencyLock()) =
        offMain { admission.admit(lock, BooleanSupplier { true }) }

    private fun assertDeferred(reason: String, admission: ColdStartAdmission, lock: JsonObject = dependencyLock()) {
        val result: ActivationResult = admit(admission, lock).orElseThrow()
        assertEquals(ActivationStatus.DEFERRED, result.status())
        assertTrue(result.message().contains(reason), result.message())
        assertFalse(host.installationSnapshot().active())
        assertTrue(host.installationSnapshot().artifacts().isEmpty(), "No code may load without a verified admission")
    }

    private fun dependencyLock(artifact: String = sha) = JsonObject().apply {
        addProperty("protocol", 1)
        addProperty("target", release["target"].asString)
        add("roots", JsonArray().apply { add(RELEASE) })
        add("releases", JsonArray().apply { add(JsonObject().apply {
            addProperty("releaseId", RELEASE); addProperty("extensionId", pin.extensionId); addProperty("version", pin.version)
            addProperty("manifestSha256", pin.manifestSha256); addProperty("artifactSha256", artifact)
        }) })
        add("modules", manifest["modules"].deepCopy())
    }

    private fun publicationLock(artifact: String = sha, localOnly: Boolean = false) = JsonObject().apply {
        addProperty("protocol", 1); addProperty("runtimeAbi", EXTENSION_RUNTIME_ABI)
        add("dependencyLock", dependencyLock(artifact).apply {
            if (localOnly) for (key in listOf("roots", "releases", "modules")) add(key, JsonArray())
        })
        add("resources", JsonArray())
        if (localOnly) add("localExtensions", JsonArray().apply { add(JsonObject().apply {
            addProperty("origin", "local"); addProperty("id", pin.extensionId); addProperty("version", pin.version)
            addProperty("manifestSha256", pin.manifestSha256); addProperty("artifactSha256", artifact)
        }) })
    }.also { it.addProperty("lockSha256", CanonicalJson.digest(it)) }

    private fun graph(message: String, lock: JsonObject): JsonObject {
        val compiled = JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["arrival","display"],"nodes":[
              {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"display","input":"in"}],"inputs":[]},
              {"id":"display","entryId":"example:display","revision":1,"configuration":{},"execution":[],"inputs":[]}]}
            """).asJsonObject
        compiled.getAsJsonArray("nodes")[1].asJsonObject.getAsJsonObject("configuration").addProperty("message", message)
        compiled.getAsJsonArray("nodes").forEach { node ->
            val entry = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"] == node.asJsonObject["entryId"] }
            node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(entry))
        }
        return JsonObject().apply {
            addProperty("protocol", 1); add("compiled", compiled)
            addProperty("graphSha256", CanonicalJson.digest(compiled)); add("lockSha256", lock["lockSha256"])
        }
    }

    /** Canonical runtime snapshot bytes; [message] null means no graphs. */
    private fun snapshotBytes(message: String?, artifact: String = sha, localOnly: Boolean = false): ByteArray {
        val resources = JsonArray()
        if (message != null) {
            val lock = publicationLock(artifact, localOnly)
            resources.add(resource("direct:component/story", ExtensionGraphMaterializer.GRAPH_KIND, graph(message, lock)))
            resources.add(resource("server:extension-lock", ExtensionGraphMaterializer.LOCK_KIND, lock))
        }
        val root = JsonObject().apply {
            add("assets", JsonArray()); addProperty("formatVersion", 1)
            add("requiredCapabilities", JsonArray().apply { if (message != null) add(ExtensionGraphMaterializer.CAPABILITY) })
            add("resources", resources)
        }
        return com.apeyron.theatron.api.runtime.CanonicalJson.serialize(root).toByteArray(Charsets.UTF_8)
    }

    /** A verified runtime snapshot as the sealed-envelope verifier would hand it over. */
    private fun snapshot(id: String, message: String?, artifact: String = sha): OpenedDeploymentEnvelope {
        val bytes = snapshotBytes(message, artifact)
        val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))
        val context = RuntimeMaterializationContext.verified(id, hash, BuildIdentity.target(), "b".repeat(64), null)
        return OpenedDeploymentEnvelope(VerifiedDeploymentEnvelope("runtime-snapshot", "tenant", "server", "installation", id, hash,
            bytes.size.toLong(), byteArrayOf(1), listOf(), Optional.of(context)), bytes)
    }

    /**
     * The real protected session over a signed, sealed deployment of [message]'s graph, active in the store:
     * restores go through the envelope verifier, this admission and the real retry queue.
     */
    private fun sealedSession(admission: ColdStartAdmission, message: String, localOnly: Boolean = false, artifact: String = sha): ProtectedRuntimeSession {
        val sealer = SealedRuntimeFixture("tenant", "server", "installation", "wrapping")
        val envelope = sealer.seal("restored", snapshotBytes(message, artifact, localOnly), BuildIdentity.target())
        val opened = sealer.open(envelope)
        offMain { RuntimeStore.open(database).use { store ->
            store.stageDeployment(RuntimeDeployment("restored", "delivery-restored", "restored", opened.verified().contentHash(),
                RuntimeDeploymentStatus.STAGED, envelope), listOf(),
                Optional.of(RuntimePresentation.from(opened.verified().materializationContext().orElseThrow())))
            store.activate("restored")
        } }
        noticeHash = opened.verified().contentHash()
        return ProtectedRuntimeSession(temp.resolve("runtime"), runtimeIo, { Optional.of(sealer.identity()) }, { "http://127.0.0.1:1" },
            { Optional.of("token") }, { sealer.rootPublicKeyPem() }, TheatronHttp.newClient(Runnable::run),
            { store, _ -> coordinator(store) }, Consumer { frames.add(it) }, Logger.getAnonymousLogger(), admission).also { closing.add(it) }
    }

    @Volatile private var noticeHash = ""
    private fun notice() = Frames.deploymentAvailable(JsonParser.parseString("""
        {"available":true,"deliveryId":"delivery-restored","acquiredDeploymentId":"restored",
         "runtimeSnapshotContentHash":"$noticeHash","protocolVersion":2,"runtimeEnvelopePath":"/envelope",
         "runtimeEnvelopeSizeBytes":1,"assetEnvelopeCount":0,"assetEnvelopeRefs":[],"requestedAt":"2026-09-12T00:00:00Z"}
        """).asJsonObject)

    private fun resource(key: String, kind: String, body: JsonObject) = JsonObject().apply {
        add("body", body); addProperty("key", key); addProperty("kind", kind)
        add("requiredCapabilities", JsonArray().apply { add(ExtensionGraphMaterializer.CAPABILITY) })
        addProperty("schemaVersion", 1)
    }

    private fun stage(store: RuntimeStore, opened: OpenedDeploymentEnvelope, activate: Boolean) {
        val verified = opened.verified()
        val id = verified.acquiredDeploymentId()
        store.stageDeployment(RuntimeDeployment(id, "delivery-$id", id, verified.contentHash(), RuntimeDeploymentStatus.STAGED, byteArrayOf(1)),
            listOf(), Optional.of(RuntimePresentation.from(verified.materializationContext().orElseThrow())))
        if (activate) store.activate(id)
    }

    private fun coordinator(store: RuntimeStore) = RuntimeActivationCoordinator(store, RuntimeSnapshotReader(BuildIdentity.target()),
        modules.runtimeMaterializers(), listOf(), MainThreadRuntimeAtomicTransition(mainThread), Consumer<String> { frames.add(it) })

    private fun emitJoin() {
        joins.toList().forEach { it.accept(UUID.randomUUID(), "Player") }
        paper.scheduler.performTicks(8)
    }

    private fun await(condition: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!condition() && System.nanoTime() < deadline) { paper.scheduler.performOneTick(); Thread.sleep(2) }
        assertTrue(condition(), "Background work did not finish")
    }

    /** Store and snapshot work refuses the server thread; the test thread keeps ticking for main-thread hops. */
    private fun <T> offMain(work: () -> T): T {
        val future = CompletableFuture.supplyAsync { work() }
        await { future.isDone }
        return future.join()
    }

    private companion object {
        const val RELEASE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        const val OTHER_RELEASE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        val ADMITTED: Instant = Instant.parse("2026-09-11T08:00:00Z")
    }
}
