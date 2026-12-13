package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.LifecycleContext
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.logging.Logger

class InstalledExtensionsTest {
    private val scheduler = TestScheduler()
    private val calls = mutableListOf<String>()
    private var now = 0L

    private inner class Hooks(private val id: String, private val failInit: Boolean = false, private val initMillis: Long = 0) : RuntimeExtension {
        override fun register(entries: EntryRegistrar) {}
        override fun initialize(context: LifecycleContext) {
            assertTrue(scheduler.isServerThread())
            calls += "init $id"; now += initMillis * 1_000_000
            check(!failInit) { "boom" }
        }
        override fun shutdown(context: LifecycleContext) { calls += "shutdown $id" }
    }

    private fun installed(vararg extensions: Pair<VerifiedArtifact, RuntimeExtension>, issues: List<ProviderIssue> = emptyList()) =
        InstalledExtensions(extensions.map { it.first } + issues.map { artifact(it.extensionId) }.distinctBy { it.id },
            extensions.map { LoadedExtension(it.first, emptyMap(), it.second) }, issues, scheduler,
            { Logger.getLogger("test.$it") }, 50) { now }

    @Test fun `initialize runs in activation order and a failure blocks the extension and its dependents only`() {
        val set = installed(
            artifact("acme:base") to Hooks("base", failInit = true),
            artifact("acme:child", dependsOn = listOf("acme:base")) to Hooks("child"),
            artifact("acme:other") to Hooks("other"),
            issues = listOf(ProviderIssue("acme:perms", "LuckPerms", ProviderIssue.State.INCOMPATIBLE, "4.0", "5..")),
        )
        assertEquals(listOf("acme:other"), set.start().map { it.artifact.id })
        assertEquals(listOf("init base", "shutdown base", "init other"), calls)
        assertEquals(mapOf("acme:perms" to BlockedExtension.Reason.PROVIDER_INCOMPATIBLE,
            "acme:base" to BlockedExtension.Reason.ACTIVATION_FAILED, "acme:child" to BlockedExtension.Reason.ACTIVATION_FAILED),
            set.blocked().associate { it.artifact.id to it.reason })
    }

    @Test fun `an initialize that overruns the budget blocks the extension`() {
        val set = installed(artifact("acme:slow") to Hooks("slow", initMillis = 51), artifact("acme:quick") to Hooks("quick", initMillis = 50))
        assertEquals(listOf("acme:quick"), set.start().map { it.artifact.id })
        assertEquals(listOf("init slow", "shutdown slow", "init quick"), calls)
    }

    @Test fun `a disabled provider retires its extensions before their shutdown and stop shuts the rest down`() {
        val perms = artifact("acme:perms", listOf(ProviderRequirement("LuckPerms", "5..")))
        val set = installed(perms to Hooks("perms"), artifact("acme:ranks", dependsOn = listOf("acme:perms")) to Hooks("ranks"),
            artifact("acme:other") to Hooks("other"))
        set.start(); calls.clear()
        assertEquals(emptySet<String>(), set.providerDisabled("Vault") { fail("Nothing declares Vault") })
        val retired = set.providerDisabled("luckperms") { calls += "retire ${it.sorted()}" }
        assertEquals(setOf("acme:perms", "acme:ranks"), retired)
        assertEquals(listOf("retire [acme:perms, acme:ranks]", "shutdown ranks", "shutdown perms"), calls)
        assertEquals(listOf(ProviderIssue("acme:perms", "LuckPerms", ProviderIssue.State.MISSING, null, "5.."),
            ProviderIssue("acme:ranks", "LuckPerms", ProviderIssue.State.MISSING, null, "5..")), set.blocked().flatMap { it.issues })
        assertEquals(listOf("acme:other"), set.runnable().map { it.artifact.id })
        calls.clear()
        set.stop()
        assertEquals(listOf("shutdown other"), calls)
        calls.clear()
        assertEquals(listOf("acme:other"), set.start().map { it.artifact.id })
        assertEquals(listOf("init other"), calls)
    }

    @Test fun `a disabled provider blames dependents only for their own chain and the blocked entries follow the blocked set`() {
        val set = installed(
            artifact("acme:perms", listOf(ProviderRequirement("Shared", "1..")), entryIds = setOf("acme:perms.check")) to Hooks("perms"),
            artifact("acme:economy", listOf(ProviderRequirement("Shared", "2..")), entryIds = setOf("acme:economy.pay")) to Hooks("economy"),
            artifact("acme:ranks", dependsOn = listOf("acme:perms"), entryIds = setOf("acme:ranks.show")) to Hooks("ranks"),
            artifact("acme:bank", dependsOn = listOf("acme:economy")) to Hooks("bank"),
            artifact("acme:both", dependsOn = listOf("acme:ranks", "acme:bank")) to Hooks("both"),
            artifact("acme:plain") to Hooks("plain"),
        )
        set.start()
        assertEquals(emptySet<String>(), set.unavailableEntries())
        set.providerDisabled("shared") {}
        assertEquals(setOf("acme:perms.check", "acme:economy.pay", "acme:ranks.show"), set.unavailableEntries())
        assertSame(set.unavailableEntries(), set.unavailableEntries())
        assertEquals(listOf("acme:plain"), set.runnable().map { it.artifact.id })
        fun required(id: String) = set.blocked().single { it.artifact.id == id }.issues.map { it.required }.sortedBy { it }
        assertEquals(listOf("1.."), required("acme:perms"))
        assertEquals(listOf("1.."), required("acme:ranks"))
        assertEquals(listOf("2.."), required("acme:economy"))
        assertEquals(listOf("2.."), required("acme:bank"))
        assertEquals(listOf("1..", "2.."), required("acme:both"))
    }

    @Test fun `entries of an extension blocked by a failed initialize become unavailable`() {
        val set = installed(artifact("acme:base", entryIds = setOf("acme:base.go")) to Hooks("base", failInit = true))
        assertEquals(emptySet<String>(), set.unavailableEntries())
        set.start()
        assertEquals(setOf("acme:base.go"), set.unavailableEntries())
    }

    @Test fun `replacing a set shuts down only what retires and initializes only what joins`() {
        val set = installed(
            artifact("acme:base", entryIds = setOf("acme:base.go")) to Hooks("base"),
            artifact("acme:child", dependsOn = listOf("acme:base")) to Hooks("child"),
            artifact("acme:other") to Hooks("other"),
        )
        set.start(); calls.clear()
        val again = artifact("acme:base", entryIds = setOf("acme:base.go"))
        val joined = artifact("acme:late", providers = listOf(ProviderRequirement("LuckPerms", null)))
        set.replace(setOf("acme:base", "acme:child"), listOf(again, joined), listOf(LoadedExtension(again, emptyMap(), Hooks("base2"))),
            listOf(ProviderIssue("acme:late", "LuckPerms", ProviderIssue.State.MISSING, null, null)))
        assertEquals(listOf("shutdown child", "shutdown base"), calls, "retired in reverse activation order")
        calls.clear()
        assertEquals(listOf("acme:other", "acme:base"), set.start().map { it.artifact.id })
        assertEquals(listOf("init base2"), calls, "what stayed is not initialized again")
        assertEquals(listOf("acme:other", "acme:base", "acme:late"), set.artifacts.map { it.id })
        assertEquals(listOf("acme:late" to BlockedExtension.Reason.PROVIDER_MISSING), set.blocked().map { it.artifact.id to it.reason })
        assertEquals(emptySet<String>(), set.unavailableEntries())
    }

    @Test fun `a replaced extension that was blocked comes back unblocked`() {
        val broken = artifact("acme:base", entryIds = setOf("acme:base.go"))
        val set = installed(broken to Hooks("base", failInit = true))
        set.start()
        assertEquals(setOf("acme:base.go"), set.unavailableEntries())
        set.replace(setOf("acme:base"), listOf(broken), listOf(LoadedExtension(broken, emptyMap(), Hooks("base2"))), emptyList())
        assertEquals(listOf("acme:base"), set.start().map { it.artifact.id })
        assertTrue(set.blocked().isEmpty())
        assertEquals(emptySet<String>(), set.unavailableEntries())
    }
}
