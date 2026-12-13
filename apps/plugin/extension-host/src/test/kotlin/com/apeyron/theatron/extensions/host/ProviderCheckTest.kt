package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path

internal fun artifact(id: String, providers: List<ProviderRequirement> = emptyList(), dependsOn: List<String> = emptyList(), entryIds: Set<String> = emptySet()) =
    VerifiedArtifact(id, "1.0.0", "acme.Runtime", "a".repeat(64), "b".repeat(64), JsonObject(), emptyMap(),
        dependsOn.map { ContractVersion(it, "1.0.0") }, emptyList(), entryIds, HostPlatform("paper-1.21.4", 21), providers)

/** Defines [ProviderApiProbe] from its bytes, so that class is visible only through this loader. */
internal class ProviderLoader : ClassLoader(getPlatformClassLoader()) {
    override fun findClass(name: String): Class<*> {
        if (name != ProviderApiProbe::class.java.name) throw ClassNotFoundException(name)
        val bytes = ProviderApiProbe::class.java.getResourceAsStream("ProviderApiProbe.class")!!.use { it.readAllBytes() }
        return defineClass(name, bytes, 0, bytes.size)
    }
}

class ProviderCheckTest {
    private val luckPerms = ProviderPlugin("5.4.102", true, ProviderLoader())
    private val worldEdit = ProviderPlugin("7.2.15+6463-5ca4dff", true, ProviderLoader())
    private val vault = ProviderPlugin("1.7.3-b131", false, ProviderLoader())
    private val plugins = mapOf("luckperms" to luckPerms, "worldedit" to worldEdit, "vault" to vault)
    private val lookup = ProviderLookup { plugins[it.lowercase()] }

    @Test fun `resolved providers expose only declared plugins and blocked extensions take their dependents`() {
        val resolution = ProviderCheck.resolve(listOf(
            artifact("acme:perms", listOf(ProviderRequirement("luckperms", "5.4..<6"))),
            artifact("acme:economy", listOf(ProviderRequirement("Vault", null))),
            artifact("acme:shop", dependsOn = listOf("acme:economy")),
            artifact("acme:build", listOf(ProviderRequirement("WorldEdit", "7.3.."))),
            artifact("acme:plain"),
            artifact("acme:holograms", listOf(ProviderRequirement("DecentHolograms", null))),
        ), lookup)
        assertEquals(listOf("acme:perms", "acme:plain"), resolution.ready.map { it.id })
        assertEquals(mapOf("acme:perms" to listOf(luckPerms.classLoader), "acme:plain" to emptyList()), resolution.classLoaders)
        assertEquals(listOf(
            ProviderIssue("acme:economy", "Vault", ProviderIssue.State.MISSING, null, null),
            ProviderIssue("acme:shop", "Vault", ProviderIssue.State.MISSING, null, null),
            ProviderIssue("acme:build", "WorldEdit", ProviderIssue.State.INCOMPATIBLE, "7.2.15+6463-5ca4dff", "7.3.."),
            ProviderIssue("acme:holograms", "DecentHolograms", ProviderIssue.State.MISSING, null, null),
        ), resolution.issues)
    }

    @Test fun `a dependent is blamed only for the providers of its own dependency chain`() {
        val resolution = ProviderCheck.resolve(listOf(
            artifact("acme:perms", listOf(ProviderRequirement("DecentHolograms", null))),
            artifact("acme:economy", listOf(ProviderRequirement("Vault", null))),
            artifact("acme:ranks", dependsOn = listOf("acme:perms")),
            artifact("acme:bank", dependsOn = listOf("acme:economy")),
            artifact("acme:both", dependsOn = listOf("acme:ranks", "acme:bank")),
        ), lookup)
        assertEquals(emptyList<VerifiedArtifact>(), resolution.ready)
        val byExtension = resolution.issues.groupBy { it.extensionId }.mapValues { (_, issues) -> issues.map { it.plugin }.sorted() }
        assertEquals(mapOf(
            "acme:perms" to listOf("DecentHolograms"), "acme:ranks" to listOf("DecentHolograms"),
            "acme:economy" to listOf("Vault"), "acme:bank" to listOf("Vault"),
            "acme:both" to listOf("DecentHolograms", "Vault"),
        ), byExtension)
    }

    @Test fun `extension classes see a declared provider's classes and never an undeclared one's`() {
        val declared = VerifiedClassLoader(artifact("acme:perms"), ClassLoader.getPlatformClassLoader(), listOf(luckPerms.classLoader))
        assertSame(luckPerms.classLoader, declared.loadClass(ProviderApiProbe::class.java.name).classLoader)
        val undeclared = VerifiedClassLoader(artifact("acme:plain"), ClassLoader.getPlatformClassLoader())
        assertThrows(ClassNotFoundException::class.java) { undeclared.loadClass(ProviderApiProbe::class.java.name) }
        assertSame(String::class.java, declared.loadClass("java.lang.String"))
    }

    @Test fun `providers declared in a package build reach its verified artifact`() {
        val verified = ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.itemProbeJar")),
                JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.itemProbeRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        assertEquals(listOf(ProviderRequirement("ProbeProvider", "1.0..<2"), ProviderRequirement("ProbeAnyVersion", null)).toSet(), verified.providers.toSet())
    }
}
