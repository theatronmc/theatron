package com.apeyron.theatron.plugin.extensions.local

import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.BuildIdentity
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest

class LocalExtensionFolderTest {
    @TempDir lateinit var folder: Path
    private val platform = HostPlatform(BuildIdentity.target(), BuildIdentity.javaRelease())
    private val example: Path = LocalJars.example
    private val contracts get() = ArtifactVerifier.verifyLocal(example, platform).contracts.toSet()

    @Test fun verifiesALocalJarAndComputesItsDigests() {
        Files.copy(example, folder.resolve("example.jar"))
        val scan = LocalExtensionFolder.scan(folder, platform)
        val artifact = scan.verified.getValue("example.jar")
        val bytes = Files.readAllBytes(example)
        assertEquals(MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }, artifact.artifactSha256)
        assertEquals(CanonicalJson.digest(artifact.manifest()), artifact.manifestSha256)
        assertTrue(scan.refused.isEmpty())
    }

    @Test fun readsRegularJarsOnlyInNameOrderAndNeverFollowsALink() {
        Files.copy(example, folder.resolve("b.jar"))
        Files.writeString(folder.resolve("notes.txt"), "ignored")
        Files.createDirectory(folder.resolve("folder.jar"))
        try { Files.createSymbolicLink(folder.resolve("a.jar"), example) } catch (_: Exception) { return }
        val scan = LocalExtensionFolder.scan(folder, platform)
        assertEquals(listOf("b.jar"), scan.verified.keys.toList())
        assertTrue(scan.refused.isEmpty())
    }

    @Test fun refusesBothJarsThatShareAnIdAndAnythingThatIsNotAnExtension() {
        Files.copy(example, folder.resolve("a.jar"))
        Files.copy(example, folder.resolve("b.jar"))
        Files.writeString(folder.resolve("broken.jar"), "not a jar")
        val scan = LocalExtensionFolder.scan(folder, platform)
        assertTrue(scan.verified.isEmpty())
        assertEquals(mapOf("a.jar" to LocalRefusal.Reason.DUPLICATE_ID, "b.jar" to LocalRefusal.Reason.DUPLICATE_ID, "broken.jar" to LocalRefusal.Reason.VERIFICATION_FAILED),
            scan.refused.associate { it.file to it.reason })
        assertEquals(null, scan.refused.first { it.file == "broken.jar" }.id)
    }

    @Test fun refusesAJarThatDoesNotDeclareTheTarget() {
        LocalJars.patched(folder.resolve("other.jar")) { manifest ->
            manifest.add("targets", com.google.gson.JsonArray().apply { add("paper-1.21.1") })
        }
        val scan = LocalExtensionFolder.scan(folder, platform)
        assertEquals(listOf(LocalRefusal.Reason.VERIFICATION_FAILED), scan.refused.map { it.reason })
    }

    @Test fun refusesTheWholeTheatronNamespaceAnIdTheEngineDistributesAndItsEntries() {
        LocalJars.write(folder.resolve("namespace.jar"), "theatron:mine")
        Files.copy(example, folder.resolve("example.jar"))
        val scan = LocalExtensionFolder.scan(folder, platform)
        val firstParty = scan.verified.getValue("example.jar")
        val byId = LocalExtensionFolder.resolve(scan, listOf(firstParty), contracts)
        assertEquals(mapOf("namespace.jar" to LocalRefusal.Reason.RESERVED_ID, "example.jar" to LocalRefusal.Reason.RESERVED_ID),
            byId.refused.associate { it.file to it.reason })
        assertTrue(byId.verified.isEmpty())
        // Another ID is no way around a first-party entry.
        val renamed = LocalJars.renamed(folder.resolve("renamed.jar"), "example:renamed")
        val entryScan = LocalExtensionFolder.resolve(
            LocalScan(mapOf("renamed.jar" to ArtifactVerifier.verifyLocal(renamed, platform)), emptyList()), listOf(firstParty), contracts)
        assertEquals(listOf(LocalRefusal.Reason.RESERVED_ID), entryScan.refused.map { it.reason })
        assertEquals("an entry ID belongs to a first-party extension", entryScan.refused.single().detail)
    }

    @Test fun refusesAnEntryAnotherLocalJarOwnsAndOnlyTheLaterFile() {
        LocalJars.renamed(folder.resolve("a.jar"), "example:a")
        LocalJars.renamed(folder.resolve("b.jar"), "example:b")
        val resolved = LocalExtensionFolder.resolve(LocalExtensionFolder.scan(folder, platform), emptyList(), contracts)
        assertEquals(setOf("a.jar"), resolved.verified.keys)
        assertEquals(mapOf("b.jar" to LocalRefusal.Reason.DUPLICATE_ID), resolved.refused.associate { it.file to it.reason })
    }

    @Test fun refusesUnresolvedModulesAndDependencies() {
        Files.copy(example, folder.resolve("example.jar"))
        val modules = LocalExtensionFolder.resolve(LocalExtensionFolder.scan(folder, platform), emptyList(), emptySet())
        assertEquals("needs module ${ArtifactVerifier.verifyLocal(example, platform).contracts.first().id}@${ArtifactVerifier.verifyLocal(example, platform).contracts.first().version}",
            modules.refused.single().detail)
        Files.delete(folder.resolve("example.jar"))
        LocalJars.write(folder.resolve("needs.jar"), "dev:needs", "dev:absent@1.0.0")
        val needs = LocalExtensionFolder.resolve(LocalExtensionFolder.scan(folder, platform), emptyList(), contracts)
        assertEquals(listOf(LocalRefusal.Reason.DEPENDENCY_UNRESOLVED), needs.refused.map { it.reason })
        assertEquals("needs dev:absent@1.0.0", needs.refused.single().detail)
    }

    @Test fun aRefusedJarDoesNotClaimEntries() {
        LocalJars.renamed(folder.resolve("a.jar"), "example:a")
        val source = LocalJars.write(folder.resolve("c.jar"), "example:c")
        LocalJars.patched(folder.resolve("b.jar"), source) { manifest ->
            manifest.addProperty("id", "example:b")
            val entries = manifest.getAsJsonArray("entries")
            val conflicting = entries[0].asJsonObject.deepCopy()
            val original = ArtifactVerifier.verifyLocal(example, platform)
            conflicting.addProperty("id", original.entryIds.first())
            entries.add(conflicting)
        }
        val resolved = LocalExtensionFolder.resolve(LocalExtensionFolder.scan(folder, platform), emptyList(), contracts)
        assertEquals(setOf("a.jar", "c.jar"), resolved.verified.keys)
        assertEquals(mapOf("b.jar" to LocalRefusal.Reason.DUPLICATE_ID), resolved.refused.associate { it.file to it.reason })
    }

    @Test fun aDependencyOnAFirstPartyExtensionThatDoesNotRunSaysSo() {
        val firstParty = ArtifactVerifier.verifyLocal(example, platform)
        LocalJars.write(folder.resolve("child.jar"), "dev:child", "${firstParty.id}@${firstParty.version}")
        val scan = LocalExtensionFolder.scan(folder, platform)
        val running = LocalExtensionFolder.resolve(scan, listOf(firstParty), contracts, listOf(firstParty))
        assertEquals(setOf("child.jar"), running.verified.keys)
        val blocked = LocalExtensionFolder.resolve(scan, listOf(firstParty), contracts, emptyList())
        assertEquals("needs ${firstParty.id}, which is not running", blocked.refused.single().detail)
    }

    @Test fun refusesOnlyTheJarsInADependencyCycle() {
        LocalJars.write(folder.resolve("a.jar"), "dev:a", "dev:b@1.0.0")
        LocalJars.write(folder.resolve("b.jar"), "dev:b", "dev:a@1.0.0")
        LocalJars.write(folder.resolve("c.jar"), "dev:c", "dev:a@1.0.0")
        LocalJars.write(folder.resolve("d.jar"), "dev:d")
        val resolved = LocalExtensionFolder.resolve(LocalExtensionFolder.scan(folder, platform), emptyList(), contracts)
        assertEquals(setOf("d.jar"), resolved.verified.keys)
        assertEquals(mapOf("a.jar" to LocalRefusal.Reason.DEPENDENCY_CYCLE, "b.jar" to LocalRefusal.Reason.DEPENDENCY_CYCLE,
            "c.jar" to LocalRefusal.Reason.DEPENDENCY_UNRESOLVED), resolved.refused.associate { it.file to it.reason })
    }

    @Test fun refusesJarsBeyondTheReportBoundsInsteadOfSendingThem() {
        repeat(LocalExtensionLimits.EXTENSIONS + 1) { LocalJars.write(folder.resolve("j%02d.jar".format(it)), "dev:j$it") }
        val scan = LocalExtensionFolder.scan(folder, platform)
        val perManifest = CanonicalJson.encode(scan.verified.values.first().manifest()).toByteArray().size
        val fits = minOf(LocalExtensionLimits.EXTENSIONS.toLong(), LocalExtensionLimits.MANIFEST_TOTAL_BYTES.toLong() / perManifest).toInt()
        assertEquals(fits, scan.verified.size)
        assertEquals(LocalExtensionLimits.EXTENSIONS + 1 - fits, scan.refused.count { it.reason == LocalRefusal.Reason.SIZE_LIMIT })
        assertEquals(scan.refused.size, scan.refused.count { it.reason == LocalRefusal.Reason.SIZE_LIMIT })
        assertEquals("j%02d.jar".format(LocalExtensionLimits.EXTENSIONS), scan.refused.last().file)
    }

    @Test fun aMissingFolderIsEmpty() {
        val scan = LocalExtensionFolder.scan(folder.resolve("absent"), platform)
        assertTrue(scan.verified.isEmpty() && scan.refused.isEmpty())
    }

    @Test fun limitsEqualTheFixtureTheEngineReads() {
        val limits = fixture().getAsJsonObject("limits")
        assertEquals(limits["extensions"].asInt, LocalExtensionLimits.EXTENSIONS)
        assertEquals(limits["manifestBytes"].asInt, LocalExtensionLimits.MANIFEST_BYTES)
        assertEquals(LocalExtensionLimits.MANIFEST_BYTES, CanonicalJson.MAX_BYTES)
        assertEquals(limits["manifestTotalBytes"].asInt, LocalExtensionLimits.MANIFEST_TOTAL_BYTES)
        assertEquals(limits["providerIssues"].asInt, LocalExtensionLimits.PROVIDER_ISSUES)
        assertEquals(limits["skippedGraphs"].asInt, LocalExtensionLimits.SKIPPED_GRAPHS)
        assertEquals(limits["reportedStates"].asInt, LocalExtensionLimits.REPORTED_STATES)
        assertEquals(setOf("extensions", "manifestBytes", "manifestTotalBytes", "providerIssues", "skippedGraphs", "reportedStates"), limits.keySet())
    }

    @Test fun aReportHasTheKeysAndBoundsOfTheFixtureTheEngineAccepts() {
        val valid = fixture().getAsJsonObject("valid")
        val rows = valid.getAsJsonArray("extensions").map { it.asJsonObject }
        val artifact = ArtifactVerifier.verifyLocal(example, platform)
        val snapshot = com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.InstallationSnapshot(emptyList(), emptySet(), false, false, 0,
            emptyList(), setOf("direct:component/story:welcome"), mapOf("direct:component/story:welcome" to setOf(artifact.id)),
            com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.LocalSnapshot(
                listOf(com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.LocalEvidence("example.jar", artifact, null),
                    com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.LocalEvidence("blocked.jar",
                        ArtifactVerifier.verifyLocal(LocalJars.write(folder.resolve("blocked.jar"), "dev:blocked"), platform),
                        com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.BlockedEvidence("dev:blocked", "0".repeat(64), "provider_missing",
                            listOf(com.apeyron.theatron.extensions.host.ProviderIssue("dev:blocked", "LuckPerms",
                                com.apeyron.theatron.extensions.host.ProviderIssue.State.MISSING, null, "5.4..<6"))))),
                listOf(LocalRefusal("twin.jar", "dev:twin", LocalRefusal.Reason.DUPLICATE_ID, "another local jar"),
                    LocalRefusal("mine.jar", "theatron:mine", LocalRefusal.Reason.RESERVED_ID, "the theatron: namespace belongs to first-party extensions"),
                    LocalRefusal("broken.jar", null, LocalRefusal.Reason.VERIFICATION_FAILED, "not a jar"))))
        val body = LocalExtensionReport.body(valid["sessionId"].asString, snapshot)
        assertEquals(valid.keySet(), body.keySet())
        assertEquals(valid["protocol"], body["protocol"])
        val sent = body.getAsJsonArray("extensions").map { it.asJsonObject }
        assertEquals(listOf("dev:blocked", "example:welcome", "dev:twin"), sent.map { it["id"].asString })
        fun keys(state: String, reason: String? = null) = rows.first { it["state"].asString == state && (reason == null || it["reason"]?.asString == reason) }.keySet()
        assertEquals(keys("blocked") - "skippedGraphs", sent[0].keySet())
        assertEquals(keys("active") + "skippedGraphs", sent[1].keySet())
        assertEquals(keys("refused"), sent[2].keySet())
        assertEquals(artifact.manifest(), sent[1]["manifest"])
        assertEquals(com.google.gson.JsonParser.parseString("""["direct:component/story:welcome"]"""), sent[1]["skippedGraphs"])
        val issue = sent[0].getAsJsonArray("providerIssues")[0].asJsonObject
        assertEquals(rows.first { it.has("providerIssues") }.getAsJsonArray("providerIssues")[0].asJsonObject.keySet(), issue.keySet())
        assertFalse(sent.any { it["id"].asString.startsWith("theatron:") })
    }

    private fun fixture(): JsonObject =
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"), "local-sync-v1.json"))).asJsonObject
}
