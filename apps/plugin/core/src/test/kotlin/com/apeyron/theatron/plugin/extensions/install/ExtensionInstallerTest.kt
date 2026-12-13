package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.audience.AudienceExtensionContract
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.BuildIdentity
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator
import com.apeyron.theatron.plugin.module.ModuleManager
import com.apeyron.theatron.plugin.runtime.InstallationIdentity
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.io.TempDir
import com.apeyron.theatron.extensions.host.HostPlatform
import java.time.Clock
import java.time.Duration
import java.util.function.BooleanSupplier
import java.util.function.Supplier
import org.mockbukkit.mockbukkit.MockBukkit
import org.mockbukkit.mockbukkit.ServerMock
import java.net.InetSocketAddress
import java.nio.file.Files
import java.nio.file.Path
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.util.*
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicReference
import java.util.function.BiConsumer
import java.util.zip.ZipFile

internal class ExtensionInstallerTest {
    private lateinit var paper: ServerMock
    private lateinit var modules: ModuleManager
    private lateinit var host: ExtensionCoordinator
    private lateinit var installer: ExtensionInstaller
    private lateinit var server: HttpServer
    private lateinit var audience: Registration
    private lateinit var plugin: org.bukkit.plugin.java.JavaPlugin
    private lateinit var identity: InstallationIdentity
    private lateinit var coldStart: ColdStartAdmission
    private lateinit var admissions: AdmittedInstallationStore
    @TempDir lateinit var runtimeDirectory: Path
    private val httpThreads = Executors.newVirtualThreadPerTaskExecutor()
    private val reports = CopyOnWriteArrayList<JsonObject>()
    private val messages = CopyOnWriteArrayList<String>()
    private val session = InstallationProtocolTest.SESSION
    private val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
    @Volatile private var jar = Files.readAllBytes(Path.of(System.getProperty("theatron.exampleJar")))
    private val desired = AtomicReference<JsonObject>()
    private val distribution = AtomicReference(DistributionOutcome.READY)
    private val downloadEntered = CountDownLatch(1)
    private val downloadRelease = CountDownLatch(1)
    @Volatile private var stallDownload = false
    // Holds the installer at its pre-activation recheck (the N-th desired call) so a cold start can overlap it.
    private val desiredCalls = java.util.concurrent.atomic.AtomicInteger()
    @Volatile private var holdDesiredFrom = Int.MAX_VALUE
    @Volatile private var failDesired = false
    private val desiredHeld = CountDownLatch(1)
    private val desiredRelease = CountDownLatch(1)
    private val logs = CopyOnWriteArrayList<String>()
    private val key = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    private val proofNonces = ConcurrentHashMap.newKeySet<String>()

    @BeforeEach fun start() {
        paper = MockBukkit.mock()
        plugin = MockBukkit.createMockPlugin("Theatron")
        modules = ModuleManager(plugin) { }
        modules.provideCapability(FlowExtensionContract.CAPABILITY, object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>) = Registration { }
            override fun message(playerId: UUID, message: String) { assertTrue(org.bukkit.Bukkit.isPrimaryThread()); messages.add(message) }
        })
        audience = modules.provideCapability(AudienceExtensionContract.CAPABILITY, AudienceExtensionContract { _, _ -> Registration { } })
        host = ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease())
        val fixture = InstallationProtocolTest.fixture()
        val lock = fixture.getAsJsonObject("desired").getAsJsonObject("lock")
        lock.add("target", release["target"])
        lock.getAsJsonArray("releases")[0].asJsonObject.apply {
            add("extensionId", release.getAsJsonObject("extension")["id"]); add("version", release.getAsJsonObject("extension")["version"])
            add("manifestSha256", release["manifestSha256"]); add("artifactSha256", release["artifactSha256"])
        }
        ZipFile(System.getProperty("theatron.exampleJar")).use { zip ->
            val definition = JsonParser.parseReader(zip.getInputStream(zip.getEntry("extension.json")).reader()).asJsonObject
            lock.add("modules", definition["modules"].deepCopy())
        }
        InstallationProtocolTest.reseal(fixture); desired.set(fixture)
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = httpThreads; server.createContext("/") { exchange -> exchange.use {
            val path = exchange.requestURI.path
            val bytes = exchange.requestBody.readAllBytes()
            fun send(status: Int, value: JsonObject) {
                val body = value.toString().toByteArray(); exchange.sendResponseHeaders(status, body.size.toLong()); exchange.responseBody.write(body)
            }
            if (path == "/artifact") {
                assertNull(exchange.requestHeaders.getFirst("Authorization"))
                exchange.sendResponseHeaders(200, jar.size.toLong())
                exchange.responseBody.write(jar, 0, 1024); exchange.responseBody.flush(); downloadEntered.countDown()
                if (stallDownload) try { downloadRelease.await(12, TimeUnit.SECONDS) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
                exchange.responseBody.write(jar, 1024, jar.size - 1024)
                return@use
            }
            val headers = exchange.requestHeaders
            val bodyHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))
            val payload = listOf(exchange.requestMethod, exchange.requestURI.toASCIIString(), headers.getFirst("x-theatron-proof-timestamp"),
                headers.getFirst("x-theatron-proof-nonce"), bodyHash).joinToString("\n")
            val verifier = Signature.getInstance("Ed25519").apply { initVerify(key.public); update(payload.toByteArray()) }
            val authenticated = headers.getFirst("Authorization") == "Bearer runtime-token"
                && headers.getFirst("x-theatron-proof-body-sha256") == bodyHash
                && verifier.verify(Base64.getUrlDecoder().decode(headers.getFirst("x-theatron-proof-signature")))
                && proofNonces.add(headers.getFirst("x-theatron-proof-nonce"))
            if (!authenticated) { send(401, JsonObject()); return@use }
            when {
                path.endsWith("/desired") -> {
                    if (desiredCalls.incrementAndGet() >= holdDesiredFrom) { desiredHeld.countDown(); desiredRelease.await(12, TimeUnit.SECONDS) }
                    if (failDesired) { send(503, JsonObject()); return@use }
                    send(200, desired.get())
                }
                path.endsWith("/distribution") -> send(200, JsonObject())
                path.contains("/artifacts/") -> send(200, JsonObject().apply {
                    addProperty("url", "http://127.0.0.1:${server.address.port}/artifact")
                    addProperty("size", jar.size); addProperty("expiresInSeconds", 60); add("release", release)
                })
                path.endsWith("/observations") -> {
                    val report = InstallationJson.parse(bytes)
                    if (report["generation"] != desired.get().getAsJsonObject("desired")["generation"]) { send(409, JsonObject()); return@use }
                    reports.add(report)
                    send(200, JsonObject().apply { addProperty("accepted", true); add("sequence", report["sequence"]) })
                }
                else -> send(404, JsonObject())
            }
        } }
        server.start()
        val pem = "-----BEGIN PRIVATE KEY-----\n" + Base64.getEncoder().encodeToString(key.private.encoded) + "\n-----END PRIVATE KEY-----"
        identity = InstallationIdentity("installation", "tenant", "server", "proof", "wrapping", "runtime-token", pem, "unused")
        admissions = AdmittedInstallationStore(runtimeDirectory.resolve(ColdStartAdmission.RECORD))
        plugin.logger.addHandler(object : java.util.logging.Handler() {
            override fun publish(record: java.util.logging.LogRecord) { logs.add(record.message) }
            override fun flush() = Unit
            override fun close() = Unit
        })
        installer = newInstaller()
    }
    private fun newInstaller(): ExtensionInstaller {
        coldStart = ColdStartAdmission(plugin, host, admissions, ColdStartAdmission.cacheDirectory(plugin), Supplier { Optional.of(identity) },
            HostPlatform(BuildIdentity.target(), BuildIdentity.javaRelease()), Duration.ZERO, Clock.systemUTC())
        return ExtensionInstaller(plugin, host, { "http://127.0.0.1:${server.address.port}" }, { Optional.of(identity) }, { true },
            { _, _ -> CompletableFuture.completedFuture(distribution.get()) }, BuildIdentity.target(), BuildIdentity.javaRelease(), coldStart)
    }
    /** A process restart with the Engine unreachable: new host and installer, the same disk. */
    private fun restartWithoutTheEngine() {
        installer.close(); host.close()
        host = ExtensionCoordinator(plugin, modules, BuildIdentity.target(), BuildIdentity.javaRelease())
        installer = newInstaller()
    }
    private fun signedLock() = desired.get().getAsJsonObject("desired").getAsJsonObject("lock").deepCopy()
    private fun admitOffline(lock: JsonObject): com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration {
        val result = CompletableFuture.supplyAsync { coldStart.admit(lock, BooleanSupplier { true }) }
        await("Local admission did not finish") { result.isDone }
        assertTrue(result.join().isEmpty, result.join().toString())
        return host.current().orElseThrow().also { assertTrue(it.active) }
    }
    private fun admittedJar() = ColdStartAdmission.cacheDirectory(plugin).resolve("${release["artifactSha256"].asString}.jar")
    @AfterEach fun stop() {
        downloadRelease.countDown(); desiredRelease.countDown(); installer.close(); host.close(); modules.close()
        server.stop(0); httpThreads.shutdownNow(); MockBukkit.unmock()
    }

    @Test fun reconnectWithAWithdrawnNewerSelectionKeepsTheOfflineCodeRunning() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine()
        val offline = admitOffline(signedLock())
        val newer = desired.get().deepCopy()
        newer.getAsJsonObject("desired").addProperty("generation", 3)
        newer.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", "0".repeat(64))
        InstallationProtocolTest.reseal(newer); newer.addProperty("blockedReason", "release_unavailable"); desired.set(newer)
        installer.linked(2, session)
        await("The blocked selection was not reported") { reports.any { it["generation"].asInt == 3 && it["reason"].asString == "artifact_unavailable" } }
        paper.scheduler.performTicks(2)
        assertSame(offline, host.current().orElseThrow()); assertTrue(offline.active)
        assertNull(admissions.read()!!.refusedAt, "Withdrawing another code set refuses nothing admitted here")
        assertTrue(coldStart.statusLine()!!.startsWith("restored offline from local admission"))
        executeResidentAction("A withdrawn newer version leaves the admitted code running")
    }

    @Test fun reconnectWithATargetMismatchIsNotARevocationAndKeepsTheOfflineCodeRunning() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine()
        val offline = admitOffline(signedLock())
        desired.set(desired.get().deepCopy().apply { addProperty("blockedReason", "target_mismatch") })
        installer.linked(2, session)
        await("The target mismatch was not reported") { reports.any { it["reason"].asString == "verification_failed" } }
        paper.scheduler.performTicks(2)
        assertSame(offline, host.current().orElseThrow()); assertTrue(offline.active)
        assertNull(admissions.read()!!.refusedAt, "The Engine's view of the session target revokes nothing")
        executeResidentAction("A target mismatch stops nothing")
    }

    @Test fun anInstallerFindingTheColdStartCodeAlreadyRunningReportsReadyWithoutActivatingAgain() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine(); reports.clear()
        desiredCalls.set(0); holdDesiredFrom = 2
        installer.linked(2, session)
        await("Installer did not reach its pre-activation recheck") { desiredHeld.count == 0L }
        val offline = admitOffline(signedLock())
        desiredRelease.countDown()
        await("Installer did not report the running code ready") { saw("ready") }
        assertSame(offline, host.current().orElseThrow()); assertTrue(offline.active)
        assertTrue(reports.none { it["reason"].asString == "activation_failed" })
        assertNull(coldStart.statusLine(), "The Engine's confirmation ends local trust")
    }

    @Test fun anInstallerAndAColdStartActivatingTogetherLeaveOneGenerationAndNoFailure() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine(); reports.clear(); logs.clear()
        desiredCalls.set(0); holdDesiredFrom = 2
        installer.linked(2, session)
        await("Installer did not reach its pre-activation recheck") { desiredHeld.count == 0L }
        val cold = CompletableFuture.supplyAsync { coldStart.admit(signedLock(), BooleanSupplier { true }) }
        // Queue the cold start's activation hop first, then the installer's, so both meet the host in one tick.
        Thread.sleep(100); paper.scheduler.performOneTick(); Thread.sleep(300)
        desiredRelease.countDown(); Thread.sleep(300)
        await("Both paths did not settle") { cold.isDone && saw("ready") }
        assertTrue(host.installationSnapshot().active())
        assertEquals(listOf(release["artifactSha256"].asString), host.installationSnapshot().artifacts().map { it.artifactSha256() })
        assertTrue(reports.none { it["reason"].asString == "activation_failed" }, "No spurious failure reaches the Engine")
        assertTrue(logs.none { "local admission failed" in it || "was superseded" in it || "reconciliation failed" in it }, logs.toString())
    }
    private fun await(message: String, condition: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8)
        while (!condition() && System.nanoTime() < deadline) { paper.scheduler.performOneTick(); Thread.sleep(3) }
        assertTrue(condition(), "$message; reports=${reports.map { it["state"].asString }}")
    }
    private fun saw(state: String, generation: Int = 2) = reports.any { it["state"].asString == state && it["generation"].asInt == generation }

    @Test fun actualHostReadinessAndModuleLossFollowLiveBindings() {
        installer.linked(1, session)
        await("Actual Kotlin host did not become ready") { saw("ready") }
        assertTrue(host.installationSnapshot().active())
        host.current().orElseThrow().execute("example:message", "installed-action", UUID.randomUUID(), JsonObject(),
            mapOf("example:welcome_text" to EntryValue.StringValue("Executed from the installed Kotlin artifact"))) { }
        await("Installed action did not reach the module contract") { messages.contains("Executed from the installed Kotlin artifact") }
        assertEquals(release["artifactSha256"].asString, host.installationSnapshot().artifacts().single().artifactSha256())
        audience.close(); paper.scheduler.performTicks(600)
        await("Module loss was not reported") { reports.any { it["reason"].asString == "missing_module" } }
        assertFalse(host.installationSnapshot().active())
    }
    @Test fun independentBranchExecutorSelectsBothDeclaredOutcomesThroughTheHost() {
        installer.linked(1, session); await("Actual Kotlin host did not become ready") { saw("ready") }
        val current = host.current().orElseThrow()
        val outcomes = CopyOnWriteArrayList<com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome>()
        for (allowed in listOf(true, false)) {
            current.execute("example:branch", "branch-$allowed", UUID.randomUUID(), JsonObject(),
                mapOf("example:allowed" to EntryValue.BooleanValue(allowed))) { outcomes.add(it) }
        }
        await("Both branch executions must finish") { outcomes.size == 2 }
        assertEquals(listOf(
            com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed("yes"),
            com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed("no"),
        ), outcomes)
        assertEquals(0, current.instanceCount); assertEquals(0, current.pendingJobs)
    }
    @Test fun slowAcquisitionDoesNotStarveNewObservationSequences() {
        stallDownload = true; installer.linked(1, session)
        await("Artifact transfer did not begin") { downloadEntered.count == 0L }
        await("Missing preparing observation") { saw("preparing") }
        val sequence = reports.maxOf { it["sequence"].asInt }
        paper.scheduler.performTicks(600)
        await("Slow transfer prevented health renewal") { reports.any { it["sequence"].asInt > sequence && it["state"].asString == "preparing" } }
        assertFalse(host.installationSnapshot().active())
        downloadRelease.countDown()
        await("Verified transfer did not activate") { saw("ready") }
    }
    @Test fun stagedProvidersCannotClaimReady() {
        distribution.set(DistributionOutcome.RESTART_REQUIRED); installer.linked(1, session)
        await("Staged provider plan must require restart") { saw("restart_required") }
        assertFalse(host.installationSnapshot().active()); assertFalse(saw("ready"))
    }
    @Test fun desiredRemovalPreservesPublishedOwnershipAndRequiresRestartForResidentCode() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val next = desired.get().deepCopy()
        next.getAsJsonObject("desired").addProperty("generation", 3)
        val lock = next.getAsJsonObject("desired").getAsJsonObject("lock")
        listOf("roots", "releases", "modules").forEach { lock.add(it, JsonArray()) }
        InstallationProtocolTest.reseal(next); desired.set(next); paper.scheduler.performTicks(600)
        await("Removal must remain restart-required") { saw("restart_required", 3) }
        assertTrue(host.installationSnapshot().active()); assertFalse(saw("ready", 3))
        executeResidentAction("Still published while removal awaits restart")
    }
    @Test fun transientDisconnectionPreservesAdmittedGameplayButExplicitUnlinkRetiresIt() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        installer.disconnected(1)
        assertTrue(host.installationSnapshot().active())
        installer.unlink()
        assertFalse(host.installationSnapshot().active())
    }

    private fun executeResidentAction(message: String) {
        host.current().orElseThrow().execute("example:message", UUID.randomUUID().toString(), UUID.randomUUID(), JsonObject(),
            mapOf("example:welcome_text" to EntryValue.StringValue(message))) { }
        await("Resident published code stopped executing") { message in messages }
    }

    @Test fun withdrawnSelectionBlocksInstallationWithoutRevokingPublishedGameplay() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val active = host.current().orElseThrow()
        val next = desired.get().deepCopy().apply { addProperty("blockedReason", "release_unavailable") }
        desired.set(next); paper.scheduler.performTicks(600)
        await("Withdrawal was not reported") { reports.any { it["reason"].asString == "artifact_unavailable" } }
        assertSame(active, host.current().orElseThrow()); assertTrue(active.active)
        executeResidentAction("Published code survives catalog withdrawal")
    }

    @Test fun failedReplacementVerificationCannotRetireThePublishedHost() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val active = host.current().orElseThrow()
        val next = desired.get().deepCopy()
        next.getAsJsonObject("desired").addProperty("generation", 3)
        next.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", "0".repeat(64))
        InstallationProtocolTest.reseal(next); desired.set(next); paper.scheduler.performTicks(600)
        await("Replacement verification failure was not reported") { reports.any { it["generation"].asInt == 3 && it["reason"].asString == "verification_failed" } }
        assertSame(active, host.current().orElseThrow()); assertTrue(active.active)
        executeResidentAction("Published code survives a bad replacement")
        assertFalse(saw("ready", 3))
    }

    @Test fun verifiedCodeReplacementStagesForRestartWhileTheCurrentProgramKeepsRunning() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val originalJar = jar
        val originalDesired = desired.get().deepCopy()
        val originalHash = release["artifactSha256"].asString
        val active = host.current().orElseThrow()
        val output = java.io.ByteArrayOutputStream()
        java.util.zip.ZipOutputStream(output).use { out ->
            ZipFile(System.getProperty("theatron.exampleJar")).use { original ->
                original.entries().asSequence().forEach { entry ->
                    out.putNextEntry(java.util.zip.ZipEntry(entry.name))
                    original.getInputStream(entry).use { it.copyTo(out) }; out.closeEntry()
                }
            }
            out.putNextEntry(java.util.zip.ZipEntry("replacement.txt")); out.write("Verified replacement".toByteArray()); out.closeEntry()
        }
        jar = output.toByteArray()
        val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(jar))
        release.addProperty("artifactSha256", hash)
        val next = desired.get().deepCopy()
        next.getAsJsonObject("desired").addProperty("generation", 3)
        next.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", hash)
        InstallationProtocolTest.reseal(next); desired.set(next); paper.scheduler.performTicks(600)
        await("Verified replacement was not staged for restart") { saw("restart_required", 3) }
        assertSame(active, host.current().orElseThrow()); assertTrue(active.active)
        assertNotEquals(hash, host.installationSnapshot().artifacts().single().artifactSha256())
        assertTrue(reports.last { it["generation"].asInt == 3 }.getAsJsonArray("loaded").isEmpty)
        executeResidentAction("Published code remains active before controlled restart")
        val replacementJar = jar
        jar = originalJar; release.addProperty("artifactSha256", originalHash)
        val restored = originalDesired.deepCopy()
        restored.getAsJsonObject("desired").addProperty("generation", 4)
        InstallationProtocolTest.reseal(restored); desired.set(restored); paper.scheduler.performTicks(600)
        await("Returning to resident code must be ready") { saw("ready", 4) }
        jar = replacementJar; release.addProperty("artifactSha256", hash)
        next.getAsJsonObject("desired").addProperty("generation", 5)
        InstallationProtocolTest.reseal(next); desired.set(next); paper.scheduler.performTicks(600)
        await("Selecting the same replacement again must still require restart") { saw("restart_required", 5) }
        assertSame(active, host.current().orElseThrow()); assertTrue(active.active)
    }
    @Test fun aVerifiedJarWithAFailingConstructorRemainsBlockedWithoutRepeatedInitialization() {
        val path = "com/apeyron/theatron/fixture/extensions/BrokenRuntime.class"
        val output = java.io.ByteArrayOutputStream()
        java.util.zip.ZipOutputStream(output).use { out ->
            ZipFile(System.getProperty("theatron.exampleJar")).use { original ->
                original.entries().asSequence().forEach { entry ->
                    if (entry.name != "theatron-extension-runtime.json") {
                        out.putNextEntry(java.util.zip.ZipEntry(entry.name))
                        original.getInputStream(entry).use { it.copyTo(out) }; out.closeEntry()
                    }
                }
            }
            out.putNextEntry(java.util.zip.ZipEntry(path))
            javaClass.classLoader.getResourceAsStream(path)!!.use { it.copyTo(out) }; out.closeEntry()
            out.putNextEntry(java.util.zip.ZipEntry("theatron-extension-runtime.json"))
            out.write("""{"protocol":${com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI},"runtimeClass":"com.apeyron.theatron.fixture.extensions.BrokenRuntime"}""".toByteArray()); out.closeEntry()
        }
        val bytes = output.toByteArray()
        val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))
        release.addProperty("artifactSha256", hash)
        val next = desired.get().deepCopy()
        next.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", hash)
        InstallationProtocolTest.reseal(next); desired.set(next); jar = bytes
        installer.linked(1, session)
        await("Failed runtime construction was not reported") { reports.any { it["reason"].asString == "activation_failed" } }
        assertFalse(host.installationSnapshot().active()); assertTrue(host.installationSnapshot().restartRequired())
        paper.scheduler.performTicks(600)
        val count = reports.size
        await("Failure status was not renewed") { reports.size > count }
        assertFalse(saw("ready"))
        assertEquals("blocked", reports.last()["state"].asString)
    }

    @Test fun onlineAdmissionRecordsTheAdmittedLockBesideTheProtectedSnapshot() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val record = admissions.read()!!
        assertEquals("installation", record.installationId); assertEquals(2, record.generation)
        assertEquals(desired.get().getAsJsonObject("desired")["lockDigest"].asString, record.lockDigest)
        assertEquals(release["target"].asString, record.target)
        assertEquals(listOf(release["artifactSha256"].asString), record.releases.map { it.pin.artifactSha256 })
        assertNull(record.refusedAt)
    }

    @Test fun reconnectAfterAnOfflineColdStartKeepsTheSameGenerationWithoutReactivation() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine()
        val offline = admitOffline(signedLock())
        executeResidentAction("Runs from local admission")
        assertTrue(coldStart.statusLine()!!.startsWith("restored offline from local admission (generation 2, admitted at "))
        reports.clear()
        installer.linked(2, session); await("Reconnect did not confirm the offline admission") { saw("ready") }
        assertSame(offline, host.current().orElseThrow()); assertTrue(offline.active)
        assertEquals(offline.generation, host.installationSnapshot().generation())
        assertNull(coldStart.statusLine())
        executeResidentAction("Same generation after reconnect")
    }

    @Test fun reconnectWithANewerGenerationOfTheSameCodeConfirmsAndRecordsIt() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine()
        val offline = admitOffline(signedLock())
        desired.set(desired.get().deepCopy().apply { getAsJsonObject("desired").addProperty("generation", 3) })
        installer.linked(2, session); await("Newer generation was not confirmed") { saw("ready", 3) }
        assertSame(offline, host.current().orElseThrow())
        await("Record did not follow the confirmed generation") { admissions.read()!!.generation == 3 }
    }

    @Test fun reconnectWithNewerCodeKeepsTheOfflineProgramAndTheAdmittedBytes() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val admitted = admittedJar()
        restartWithoutTheEngine()
        val offline = admitOffline(signedLock())
        val hash = replaceJar(3)
        installer.linked(2, session); await("Newer code must require a restart") { saw("restart_required", 3) }
        assertSame(offline, host.current().orElseThrow()); assertTrue(offline.active)
        assertTrue(Files.exists(admitted), "Staging newer code must not evict the admitted bytes")
        assertNotEquals(hash, admissions.read()!!.releases.single().pin.artifactSha256)
        assertTrue(coldStart.statusLine()!!.endsWith("the Engine selected other code, restart to apply it"))
        assertNotNull(admissions.read()!!.supersededBy, "The next cold start must wait for this selection, not race it")
        assertTrue(installer.restartPending())
        executeResidentAction("Offline program runs until the controlled restart")
    }

    @Test fun aFailedPollAfterStagingKeepsTheRestartMarkAndTheRestartPending() {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        restartWithoutTheEngine()
        admitOffline(signedLock())
        replaceJar(3)
        installer.linked(2, session); await("Newer code must require a restart") { saw("restart_required", 3) }
        val mark = admissions.read()!!.supersededBy
        assertNotNull(mark)
        failDesired = true
        val polls = desiredCalls.get()
        await("The next poll did not fail") {
            paper.scheduler.performTicks(600)
            desiredCalls.get() > polls && logs.any { "reconciliation failed" in it }
        }
        assertEquals(mark, admissions.read()!!.supersededBy, "One failed poll must not let the next cold start race the staged code")
        assertTrue(installer.restartPending())
        assertFalse(saw("blocked", 3))
    }

    @Test fun reconnectWithAWithdrawnExtensionStopsTheOfflineProgramAndKeepsLocalState() =
        reconnectRefusing(desired.get().deepCopy().apply { addProperty("blockedReason", "release_unavailable") })

    @Test fun reconnectWithTheInstallationRemovedStopsTheOfflineProgramAndKeepsLocalState() =
        reconnectRefusing(JsonParser.parseString("""{"desired":null,"blockedReason":null}""").asJsonObject)

    private fun reconnectRefusing(answer: JsonObject) {
        installer.linked(1, session); await("Initial host not ready") { saw("ready") }
        val lock = signedLock()
        restartWithoutTheEngine()
        val offline = admitOffline(lock)
        desired.set(answer)
        installer.linked(2, session)
        await("The Engine's refusal did not stop the offline program") { !offline.active }
        assertFalse(host.installationSnapshot().active())
        assertTrue(coldStart.statusLine()!!.startsWith("local admission stopped: "))
        assertNotNull(admissions.read()!!.refusedAt)
        assertTrue(Files.exists(admittedJar()), "Revocation deletes nothing local")
        restartWithoutTheEngine()
        val again = CompletableFuture.supplyAsync { coldStart.admit(lock, BooleanSupplier { true }) }
        await("Second cold start did not finish") { again.isDone }
        assertTrue(again.join().orElseThrow().message().contains("the Engine withdrew this admission"))
        assertFalse(host.installationSnapshot().active())
    }

    private fun replaceJar(generation: Int): String {
        val output = java.io.ByteArrayOutputStream()
        java.util.zip.ZipOutputStream(output).use { out ->
            ZipFile(System.getProperty("theatron.exampleJar")).use { original ->
                original.entries().asSequence().forEach { entry ->
                    out.putNextEntry(java.util.zip.ZipEntry(entry.name))
                    original.getInputStream(entry).use { it.copyTo(out) }; out.closeEntry()
                }
            }
            out.putNextEntry(java.util.zip.ZipEntry("replacement.txt")); out.write("Verified replacement".toByteArray()); out.closeEntry()
        }
        jar = output.toByteArray()
        val hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(jar))
        release.addProperty("artifactSha256", hash)
        val next = desired.get().deepCopy()
        next.getAsJsonObject("desired").addProperty("generation", generation)
        next.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", hash)
        InstallationProtocolTest.reseal(next); desired.set(next)
        return hash
    }

}
