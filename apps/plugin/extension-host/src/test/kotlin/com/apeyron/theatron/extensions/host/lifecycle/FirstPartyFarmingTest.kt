package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.api.world.WorldBlockOperationsContract
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.AreaBreak
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Crop
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Harvest
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Harvested
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Refill
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Refilled
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Source
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Water
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Mineable
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.Optional
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.function.BooleanSupplier
import java.util.zip.ZipInputStream

class FirstPartyFarmingTest {
    private val blocksKey = ContractKey(WorldBlockOperationsContract.CAPABILITY.id(), WorldBlockOperationsContract.VERSION,
        WorldBlockOperationsContract::class.java)
    private val mining = "theatron:farming.area-mining"
    private val harvest = "theatron:farming.harvest"
    private val watering = "theatron:farming.water"
    private val refilling = "theatron:farming.refill"
    /** World's block operations, each kind failing unless a test supplies it. */
    private fun blocks(onArea: (AreaBreak) -> EffectOperation<Outcome> = { error("Unexpected area break") },
                       onHarvest: (Harvest) -> EffectOperation<Harvested> = { error("Unexpected harvest") },
                       onWater: (Water) -> EffectOperation<Outcome> = { error("Unexpected watering") },
                       onRefill: (Refill) -> EffectOperation<Refilled> = { error("Unexpected refill") }) =
        object : WorldBlockOperationsContract {
            override fun breakArea(request: AreaBreak) = onArea(request)
            override fun harvest(request: Harvest) = onHarvest(request)
            override fun water(request: Water) = onWater(request)
            override fun refill(request: Refill) = onRefill(request)
        }
    private val origin = BlockPosition(UUID.randomUUID(), 8, 64, -3)
    private fun artifact(name: String) = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
        HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
    private fun details(position: BlockPosition?) = mapOf("theatron:farming.details" to EntryValue.StructuredValue(ItemObservation.TYPE_ID,
        JsonObject().apply {
            addProperty("sourceId", UUID.randomUUID().toString()); addProperty("slot", "main-hand")
            position?.let { add("blockPosition", it.toJson()); addProperty("blockMaterial", "minecraft:stone") }
        }))
    private fun configuration(json: String) = JsonParser.parseString(json).asJsonObject

    @Test fun `farming package ships area mining as one bounded at-most-once entry with no Paper access`() {
        val farming = artifact("farming")
        assertEquals("theatron:farming", farming.id); assertEquals("1.3.1", farming.version)
        val manifest = farming.manifest()
        assertEquals(JsonParser.parseString("""[{"id":"theatron:block-operations","version":"1.2.0"}]"""), manifest.getAsJsonArray("modules"))
        val entry = manifest.getAsJsonArray("entries").map { it.asJsonObject }.single { it["id"].asString == mining }
        assertEquals(mining, entry["id"].asString)
        assertEquals("at-most-once", entry.getAsJsonObject("lifecycle")["effect"].asString)
        assertEquals("theatron:block-operations", entry.getAsJsonObject("lifecycle")["contract"].asString)
        val nodes = entry.getAsJsonObject("configuration").getAsJsonArray("nodes").map { it.asJsonObject }.associateBy { it["id"].asString }
        assertEquals(1, nodes.getValue("radiusValue")["minimum"].asInt); assertEquals(4, nodes.getValue("radiusValue")["maximum"].asInt)
        assertEquals(1, nodes.getValue("depthValue")["minimum"].asInt); assertEquals(3, nodes.getValue("depthValue")["maximum"].asInt)
        assertEquals(listOf("any", "pickaxe", "axe", "shovel", "hoe"), nodes.getValue("mineableValue").getAsJsonArray("values").map { it.asString })
        val outputs = entry.getAsJsonArray("ports").map { it.asJsonObject }
            .filter { it["direction"].asString == "output" && it["channel"].asString == "execution" }.map { it["id"].asString }
        assertEquals(listOf("out", "partial"), outputs)
        val classes = mutableListOf<String>()
        ZipInputStream(Files.newInputStream(Path.of(System.getProperty("theatron.farmingJar")))).use { jar ->
            while (true) {
                val file = jar.nextEntry ?: break
                if (!file.name.endsWith(".class")) continue
                classes.add(file.name)
                val constants = String(jar.readAllBytes(), Charsets.ISO_8859_1)
                for (forbidden in listOf("org/bukkit", "io/papermc", "com/destroystokyo", "net/minecraft"))
                    assertFalse(constants.contains(forbidden), "${file.name} references $forbidden")
            }
        }
        assertTrue(classes.isNotEmpty())
    }

    @Test fun `area mining cannot load without the exact block operations contract`() {
        val farming = artifact("farming")
        val bindings = ModuleBindings(TestScheduler())
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(farming), bindings.available()) }
        bindings.provide(ContractKey(WorldBlockOperationsContract.CAPABILITY.id(), "0.9.0", WorldBlockOperationsContract::class.java),
            blocks())
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(farming), bindings.available()) }
        bindings.revoke(WorldBlockOperationsContract.CAPABILITY.id())
        bindings.provide(blocksKey, blocks())
        assertEquals(1, ExtensionLoader.load(listOf(farming), bindings.available()).size)
    }

    @Test fun `area mining submits one area break and reports typed outcomes while the host authority lives only as long as the execution`() {
        val farming = artifact("farming")
        val outcomes = listOf(Outcome(AbilityOutcome.APPLIED, 5, 3, "finished"), Outcome(AbilityOutcome.PARTIAL, 2, 1, "the tool broke"),
            Outcome(AbilityOutcome.NO_ELIGIBLE_TARGET, 0, 4, "no block could be broken"),
            Outcome(AbilityOutcome.DENIED, 0, 2, "protection refused every block"),
            Outcome.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The player already has a bulk block job"),
            Outcome.refused(AbilityOutcome.STALE, "No tool is held"), Outcome(AbilityOutcome.CANCELLED, 1, 0, "the player left"),
            Outcome(AbilityOutcome.FAILED, 0, 0, "the server failed"))
        val configurations = listOf("""{"radius":2}""" to AreaBreak(UUID(0, 0), origin, 2, 1, Mineable.ANY, mining),
            """{"radius":4,"depth":3,"mineable":"axe"}""" to AreaBreak(UUID(0, 0), origin, 4, 3, Mineable.AXE, mining))
        for ((json, shape) in configurations)
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (outcome in outcomes) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<AreaBreak>()
            val probes = mutableListOf<BooleanSupplier>()
            val completion = CompletableFuture<Outcome>()
            bindings.provide(blocksKey, blocks(onArea = { request ->
                requests.add(request); probes.add(EffectInvocation.capture()); EffectOperation(UUID.randomUUID(), completion)
            }))
            GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val reported = mutableListOf<ExecutionOutcome>()
                val handle = host.execute(mining, "mine", player, configuration(json), details(origin), reported::add)
                val label = "$json/$retire/${outcome.outcome()}"
                assertEquals(listOf(AreaBreak(player, origin, shape.radius(), shape.layers(), shape.mineable(), mining)), requests, label)
                // World rechecks this probe before every block: live while the execution waits for the job.
                assertTrue(probes.single().asBoolean, label)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldBlockOperationsContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                if (retire != "none") assertFalse(probes.single().asBoolean, "$label: a retired execution can no longer mutate")
                completion.complete(outcome); scheduler.advance(5)
                val counts = mapOf("theatron:farming.changed" to EntryValue.IntegerValue(outcome.changed().toLong()),
                    "theatron:farming.skipped" to EntryValue.IntegerValue(outcome.skipped().toLong()))
                if (retire != "none") assertTrue(reported.isEmpty(), label)
                else assertEquals(listOf(when (outcome.outcome()) {
                    AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                    AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                    else -> ExecutionOutcome.Failed("farming.area-mining-${outcome.outcome().code()}", outcome.detail())
                }), reported, label)
                assertFalse(probes.single().asBoolean, "$label: a finished execution can no longer mutate")
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
        // Outside any host call there is nothing to revoke.
        assertTrue(EffectInvocation.capture().asBoolean)
    }

    @Test fun `area mining rejects out of bound configuration and claims nothing without a broken block`() {
        val farming = artifact("farming")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<AreaBreak>()
        bindings.provide(blocksKey, blocks(onArea = { request -> requests.add(request); error("Refused input must not break blocks") }))
        GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            for (json in listOf("""{}""", """{"radius":0}""", """{"radius":5}""", """{"radius":"2"}""", """{"radius":2,"depth":0}""",
                """{"radius":2,"depth":4}""", """{"radius":2,"mineable":"sword"}""", """{"radius":2,"extra":1}""")) {
                val reported = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute(mining, "invalid", player, configuration(json), details(origin), reported::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || reported.single() is ExecutionOutcome.Failed, json)
            }
            val reported = mutableListOf<ExecutionOutcome>()
            host.execute(mining, "air", player, configuration("""{"radius":1}"""), details(null), reported::add)
            scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Failed("farming.area-mining-no-eligible-target", "The observation names no broken block")), reported)
            assertTrue(requests.isEmpty())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `harvest ships bounded crop choices and claims one World harvest, reporting typed outcomes across retirement`() {
        val farming = artifact("farming")
        val entry = farming.manifest().getAsJsonArray("entries").map { it.asJsonObject }.single { it["id"].asString == harvest }
        assertEquals("at-most-once", entry.getAsJsonObject("lifecycle")["effect"].asString)
        assertEquals("theatron:block-operations", entry.getAsJsonObject("lifecycle")["contract"].asString)
        val nodes = entry.getAsJsonObject("configuration").getAsJsonArray("nodes").map { it.asJsonObject }.associateBy { it["id"].asString }
        assertEquals(0, nodes.getValue("radiusValue")["minimum"].asInt); assertEquals(4, nodes.getValue("radiusValue")["maximum"].asInt)
        assertEquals(0, nodes.getValue("heightValue")["minimum"].asInt); assertEquals(4, nodes.getValue("heightValue")["maximum"].asInt)
        assertEquals(listOf("inventory", "none"), nodes.getValue("replantValue").getAsJsonArray("values").map { it.asString })
        assertEquals(listOf("out", "partial"), entry.getAsJsonArray("ports").map { it.asJsonObject }
            .filter { it["direction"].asString == "output" && it["channel"].asString == "execution" }.map { it["id"].asString })
        val reports = listOf(Harvested(AbilityOutcome.APPLIED, 9, 9, 0, "finished"), Harvested(AbilityOutcome.PARTIAL, 9, 4, 0, "5 without a seed"),
            Harvested.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No mature crop"), Harvested(AbilityOutcome.DENIED, 0, 0, 3, "protection"),
            Harvested(AbilityOutcome.CANCELLED, 2, 1, 0, "the player left"), Harvested.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "busy"))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (report in reports) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<Harvest>()
            val completion = CompletableFuture<Harvested>()
            bindings.provide(blocksKey, blocks(onHarvest = { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) }))
            GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val reported = mutableListOf<ExecutionOutcome>()
                val handle = host.execute(harvest, "harvest", player,
                    configuration("""{"radius":2,"height":1,"carrots":false,"replant":"none"}"""), details(origin), reported::add)
                val label = "$retire/${report.outcome()}"
                assertEquals(listOf(Harvest(player, origin, 2, 1, setOf(Crop.WHEAT, Crop.POTATOES, Crop.BEETROOTS, Crop.NETHER_WART),
                    false, harvest)), requests, label)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldBlockOperationsContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(report); scheduler.advance(5)
                val counts = mapOf("theatron:farming.harvested" to EntryValue.IntegerValue(report.harvested().toLong()),
                    "theatron:farming.replanted" to EntryValue.IntegerValue(report.replanted().toLong()),
                    "theatron:farming.skipped" to EntryValue.IntegerValue(report.skipped().toLong()))
                if (retire != "none") assertTrue(reported.isEmpty(), label)
                else assertEquals(listOf(when (report.outcome()) {
                    AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                    AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                    else -> ExecutionOutcome.Failed("farming.harvest-${report.outcome().code()}", report.detail())
                }), reported, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `harvest refuses out of bound configuration and claims nothing without a clicked block or a chosen crop`() {
        val farming = artifact("farming")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<Harvest>()
        bindings.provide(blocksKey, blocks(onHarvest = { request -> requests.add(request); error("Refused input must not harvest") }))
        GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            for (json in listOf("""{}""", """{"radius":1}""", """{"radius":5,"height":0}""", """{"radius":1,"height":5}""",
                    """{"radius":-1,"height":0}""", """{"radius":1,"height":1,"wheat":"yes"}""", """{"radius":1,"height":1,"replant":"always"}""",
                    """{"radius":1,"height":1,"extra":1}""")) {
                val reported = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute(harvest, "invalid", player, configuration(json), details(origin), reported::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || reported.single() is ExecutionOutcome.Failed, json)
            }
            val reported = mutableListOf<ExecutionOutcome>()
            host.execute(harvest, "none", player, configuration(
                """{"radius":1,"height":0,"wheat":false,"carrots":false,"potatoes":false,"beetroots":false,"netherWart":false}"""),
                details(origin), reported::add)
            host.execute(harvest, "air", player, configuration("""{"radius":1,"height":0}"""), details(null), reported::add)
            scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Failed("farming.harvest-no-eligible-target", "No crop kind is chosen"),
                ExecutionOutcome.Failed("farming.harvest-no-eligible-target", "The observation names no clicked block")), reported)
            assertTrue(requests.isEmpty())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `watering and refilling each claim one World operation and report typed outcomes across retirement`() {
        val farming = artifact("farming")
        val entries = farming.manifest().getAsJsonArray("entries").map { it.asJsonObject }.associateBy { it["id"].asString }
        for (id in listOf(watering, refilling)) {
            assertEquals("at-most-once", entries.getValue(id).getAsJsonObject("lifecycle")["effect"].asString, id)
            assertEquals("theatron:block-operations", entries.getValue(id).getAsJsonObject("lifecycle")["contract"].asString, id)
        }
        val nodes = entries.getValue(watering).getAsJsonObject("configuration").getAsJsonArray("nodes").map { it.asJsonObject }.associateBy { it["id"].asString }
        assertEquals(0, nodes.getValue("radiusValue")["minimum"].asInt); assertEquals(4, nodes.getValue("radiusValue")["maximum"].asInt)
        assertEquals(1, nodes.getValue("moistureValue")["minimum"].asInt); assertEquals(7, nodes.getValue("moistureValue")["maximum"].asInt)
        // Nothing to water is its own way on, where a program refunds the charge it spent before watering.
        assertEquals(listOf("out", "partial", "nothing"), entries.getValue(watering).getAsJsonArray("ports").map { it.asJsonObject }
            .filter { it["direction"].asString == "output" && it["channel"].asString == "execution" }.map { it["id"].asString })
        val waterReports = listOf(Outcome(AbilityOutcome.APPLIED, 7, 1, "finished"), Outcome(AbilityOutcome.PARTIAL, 2, 0, "the tool is no longer held"),
            Outcome.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No dry farmland"), Outcome(AbilityOutcome.DENIED, 0, 3, "protection"),
            Outcome.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "busy"))
        val refillReports = listOf(Refilled(AbilityOutcome.APPLIED, Optional.of(Source.CAULDRON), "Filled from a water cauldron"),
            Refilled.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No water"), Refilled.refused(AbilityOutcome.DENIED, "Protection"),
            Refilled.refused(AbilityOutcome.STALE, "The player is unavailable"))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (report in waterReports.map { it as Any } + refillReports) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<Any>()
            val waterDone = CompletableFuture<Outcome>(); val refillDone = CompletableFuture<Refilled>()
            bindings.provide(blocksKey, blocks(onWater = { request -> requests.add(request); EffectOperation(UUID.randomUUID(), waterDone) },
                onRefill = { request -> requests.add(request); EffectOperation(UUID.randomUUID(), refillDone) }))
            GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val reported = mutableListOf<ExecutionOutcome>()
                val label = "$retire/$report"
                val handle = if (report is Outcome) host.execute(watering, "water", player, configuration("""{"radius":3,"moisture":5}"""),
                    details(origin), reported::add)
                    else host.execute(refilling, "refill", player, configuration("{}"), emptyMap(), reported::add)
                assertEquals(listOf(if (report is Outcome) Water(player, origin, 3, 5, watering) else Refill(player, refilling)), requests, label)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldBlockOperationsContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                if (report is Outcome) waterDone.complete(report) else refillDone.complete(report as Refilled)
                scheduler.advance(5)
                val expected = when (report) {
                    is Outcome -> {
                        val counts = mapOf("theatron:farming.changed" to EntryValue.IntegerValue(report.changed().toLong()),
                            "theatron:farming.skipped" to EntryValue.IntegerValue(report.skipped().toLong()))
                        when (report.outcome()) {
                            AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                            AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                            AbilityOutcome.NO_ELIGIBLE_TARGET -> ExecutionOutcome.Completed("nothing", counts)
                            else -> ExecutionOutcome.Failed("farming.water-${report.outcome().code()}", report.detail())
                        }
                    }
                    else -> (report as Refilled).let {
                        if (it.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out", mapOf("theatron:farming.source" to EntryValue.StringValue("cauldron")))
                        else ExecutionOutcome.Failed("farming.refill-${it.outcome().code()}", it.detail())
                    }
                }
                if (retire != "none") assertTrue(reported.isEmpty(), label) else assertEquals(listOf(expected), reported, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `watering refuses out of bound configuration and without a clicked block claims nothing and has nothing to water`() {
        val farming = artifact("farming")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<Water>()
        bindings.provide(blocksKey, blocks(onWater = { request -> requests.add(request); error("Refused input must not water") }))
        GenerationHost(1, ExtensionLoader.load(listOf(farming), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            for (json in listOf("""{}""", """{"radius":1}""", """{"radius":5,"moisture":7}""", """{"radius":1,"moisture":0}""",
                    """{"radius":1,"moisture":8}""", """{"radius":1,"moisture":7,"extra":1}""")) {
                val reported = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute(watering, "invalid", player, configuration(json), details(origin), reported::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || reported.single() is ExecutionOutcome.Failed, json)
            }
            val reported = mutableListOf<ExecutionOutcome>()
            host.execute(watering, "air", player, configuration("""{"radius":1,"moisture":7}"""), details(null), reported::add)
            scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Completed("nothing", mapOf("theatron:farming.changed" to EntryValue.IntegerValue(0),
                "theatron:farming.skipped" to EntryValue.IntegerValue(0)))), reported)
            assertTrue(requests.isEmpty())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }
}
