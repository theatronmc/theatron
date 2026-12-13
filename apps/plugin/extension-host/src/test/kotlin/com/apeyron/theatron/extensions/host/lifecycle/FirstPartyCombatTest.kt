package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemBleedContract
import com.apeyron.theatron.api.content.ItemComboContract
import com.apeyron.theatron.api.content.ItemCooldownContract
import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.ItemExplosiveContract
import com.apeyron.theatron.api.content.ItemInteractionContract
import com.apeyron.theatron.api.content.ItemInventoryContract
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.content.ItemProjectileContract
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.content.ItemThrustContract
import com.apeyron.theatron.api.player.PlayerHealingContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.story.StoryState
import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.EntityTargetShape
import com.apeyron.theatron.api.world.ExplosiveProjectile
import com.apeyron.theatron.api.world.WorldEntityDashStrikesContract
import com.apeyron.theatron.api.world.WorldEntityEffectsContract
import com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract
import com.apeyron.theatron.api.world.WorldEntityStrikesContract
import com.apeyron.theatron.api.world.WorldEntityTargetsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.api.world.WorldLightningContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.nio.file.Files
import java.nio.file.Path
import java.util.Optional
import java.util.OptionalDouble
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.function.Consumer
import java.util.zip.ZipInputStream

private val dashStrikesKey = ContractKey(WorldEntityDashStrikesContract.CAPABILITY.id(), WorldEntityDashStrikesContract.VERSION, WorldEntityDashStrikesContract::class.java)
private val filteredStrikesKey = ContractKey(WorldEntityFilteredStrikesContract.CAPABILITY.id(), WorldEntityFilteredStrikesContract.VERSION, WorldEntityFilteredStrikesContract::class.java)
private val strikesKey = ContractKey(WorldEntityStrikesContract.CAPABILITY.id(), WorldEntityStrikesContract.VERSION, WorldEntityStrikesContract::class.java)
private val targetsKey = ContractKey(WorldEntityTargetsContract.CAPABILITY.id(), WorldEntityTargetsContract.VERSION, WorldEntityTargetsContract::class.java)
private val entityEffectsKey = ContractKey(WorldEntityEffectsContract.CAPABILITY.id(), WorldEntityEffectsContract.VERSION, WorldEntityEffectsContract::class.java)

/** Combat pins the World strike contracts exactly; tests about another entry provide ones that must never run. */
private fun ModuleBindings.provideUnusedStrikes() {
    provideStrikes(WorldEntityStrikesContract { error("Unexpected strike") })
    provide(targetsKey, WorldEntityTargetsContract { error("Unexpected selection") })
}

/** Existing tests omit dashSpeed and must continue submitting stationary strikes. */
private fun ModuleBindings.provideStrikes(implementation: WorldEntityStrikesContract) {
    provide(strikesKey, implementation)
    provide(filteredStrikesKey, WorldEntityFilteredStrikesContract { request -> implementation.strike(request.strike()) })
    provide(dashStrikesKey, WorldEntityDashStrikesContract { request ->
        assertEquals(0.0, request.dashSpeed(), "Omitted dashSpeed must preserve old graph behavior")
        implementation.strike(request.strike())
    })
    provide(entityEffectsKey, object : WorldEntityEffectsContract {
        override fun submit(request: WorldEntityEffectsContract.Request): EffectOperation<WorldEntityEffectsContract.Result> = error("Unexpected entity effect")
        override fun damage(request: WorldEntityEffectsContract.Damage): EffectOperation<WorldEntityEffectsContract.Damaged> = error("Unexpected entity damage")
    })
}

private fun ModuleBindings.provideEntityEffects(implementation: WorldEntityEffectsContract) {
    revoke(WorldEntityEffectsContract.CAPABILITY.id())
    provide(entityEffectsKey, implementation)
}

private val thrustsKey = ContractKey(ItemThrustContract.CAPABILITY.id(), ItemThrustContract.VERSION, ItemThrustContract::class.java)

/** Combat pins Content's charged-thrust contract; tests about another entry provide one that must never run. */
private fun ModuleBindings.provideUnusedThrusts() = provide(thrustsKey, thrusts({ error("Unexpected charge") }, { error("Unexpected release") }))

private fun thrusts(charge: (ItemThrustContract.Charge) -> EffectOperation<ItemThrustContract.Charged>,
                    release: (ItemThrustContract.Release) -> EffectOperation<ItemThrustContract.Released>) = object : ItemThrustContract {
    override fun charge(request: ItemThrustContract.Charge) = charge(request)
    override fun release(request: ItemThrustContract.Release) = release(request)
}

private val explosivesKey = ContractKey(ItemExplosiveContract.CAPABILITY.id(), ItemExplosiveContract.VERSION, ItemExplosiveContract::class.java)

/** Combat pins Content's explosive launch; tests about another entry provide one that must never run. */
private fun ModuleBindings.provideUnusedExplosives() = provide(explosivesKey, ItemExplosiveContract { error("Unexpected launch") })

class FirstPartyCombatTest {
    private val healingKey = ContractKey(PlayerHealingContract.CAPABILITY.id(), PlayerHealingContract.VERSION, PlayerHealingContract::class.java)
    private val bleedKey = ContractKey(ItemBleedContract.CAPABILITY.id(), ItemBleedContract.VERSION, ItemBleedContract::class.java)
    private val lightningKey = ContractKey(WorldLightningContract.CAPABILITY.id(), WorldLightningContract.VERSION, WorldLightningContract::class.java)
    /** The package pins every contract; a test about one still has to satisfy the others to load. */
    private fun ModuleBindings.provideUnusedBleeds() = provide(bleedKey, ItemBleedContract { error("Unexpected bleed") })
    private fun ModuleBindings.provideUnusedLightning() = provide(lightningKey, WorldLightningContract { error("Unexpected strike") })
    private val comboKey = ContractKey(ItemComboContract.CAPABILITY.id(), ItemComboContract.VERSION, ItemComboContract::class.java)
    private fun ModuleBindings.provideUnusedCombos() = provide(comboKey, ItemComboContract { error("Unexpected combo") })
    private fun comboConfig(hits: Int = 3, window: Int = 60, horizontal: String = "2", vertical: String = "0.5") = JsonParser.parseString(
        """{"item":{"kind":"theatron:item","key":"item:first"},"hits":$hits,"window":$window,"horizontal":"$horizontal","vertical":"$vertical"}""").asJsonObject
    private fun comboValues(victim: UUID = UUID.randomUUID(), damage: Double = 4.0, raw: String = victim.toString()) =
        mapOf("theatron:combat.victim" to EntryValue.StringValue(raw), "theatron:combat.damage" to binary64(damage))
    private fun lightningConfig(range: Int = 16, strikes: Int = 3, spread: String = "2", mode: String = "damaging") =
        JsonParser.parseString("""{"range":$range,"strikes":$strikes,"spread":"$spread","mode":"$mode"}""").asJsonObject
    private fun bleedConfig(chance: String = "1", interval: Int = 20, duration: Int = 100) = JsonParser.parseString(
        """{"item":{"kind":"theatron:item","key":"item:first"},"chance":"$chance","damage":"2.5","interval":$interval,"duration":$duration}""").asJsonObject
    private fun artifact(name: String) = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
        HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
    private fun binary64(value: Double) = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(value).toJson())
    private fun amount(value: String) = JsonObject().apply { addProperty("amount", value) }
    private fun cone(range: String = "8", angle: String = "60", maxTargets: Int? = 16, damage: String? = "2.5") = JsonObject().apply {
        addProperty("range", range); addProperty("angle", angle)
        maxTargets?.let { addProperty("maxTargets", it) }; damage?.let { addProperty("damage", it) }
    }

    @Test fun `combat package ships bounded at-most-once abilities and a read-only cone query with no Paper access`() {
        val combat = artifact("combat")
        assertEquals("theatron:combat", combat.id); assertEquals("1.9.3", combat.version)
        val manifest = combat.manifest()
        assertEquals(JsonParser.parseString("""[{"id":"theatron:player-healing","version":"1.0.0"},{"id":"theatron:item-bleeds","version":"1.0.0"},
            {"id":"theatron:world-lightning","version":"1.0.0"},{"id":"theatron:entity-dash-strikes","version":"1.0.0"},{"id":"theatron:entity-filtered-strikes","version":"1.0.0"},{"id":"theatron:entity-targets","version":"1.0.0"},{"id":"theatron:entity-effects","version":"3.1.0"},
            {"id":"theatron:item-combos","version":"1.0.0"},{"id":"theatron:item-thrusts","version":"1.0.0"},
            {"id":"theatron:item-explosives","version":"2.0.0"}]"""),
            manifest.getAsJsonArray("modules"))
        val entries = manifest.getAsJsonArray("entries").associate { it.asJsonObject["id"].asString to it.asJsonObject }
        assertEquals(setOf("theatron:combat.lifeleech", "theatron:combat.bleed", "theatron:combat.lightning", "theatron:combat.filtered-cone",
            "theatron:combat.cone-targets", "theatron:combat.combo", "theatron:combat.thrust-charge", "theatron:combat.thrust-release", "theatron:combat.thrust",
            "theatron:combat.projectile", "theatron:combat.hit-effect", "theatron:combat.hit-knockback"), entries.keys)
        fun bounds(entry: String, node: String) = entries.getValue(entry).getAsJsonObject("configuration").getAsJsonArray("nodes")
            .map { it.asJsonObject }.single { it["id"].asString == node }.let { listOf(it["kind"].asString, it["minimum"].asString, it["maximum"].asString) }
        fun lifecycle(entry: String) = entries.getValue(entry).getAsJsonObject("lifecycle")
        assertEquals("at-most-once", lifecycle("theatron:combat.lifeleech")["effect"].asString)
        assertEquals("theatron:player-healing", lifecycle("theatron:combat.lifeleech")["contract"].asString)
        assertEquals(listOf("decimal", "0.01", "2048"), bounds("theatron:combat.lifeleech", "amountValue"))
        // The cone claims one World strike; its query is an effect-free evaluation on the read-only contract.
        assertEquals("at-most-once", lifecycle("theatron:combat.filtered-cone")["effect"].asString)
        assertEquals("theatron:entity-filtered-strikes", lifecycle("theatron:combat.filtered-cone")["contract"].asString)
        assertEquals("condition", entries.getValue("theatron:combat.cone-targets")["family"].asString)
        assertEquals("none", lifecycle("theatron:combat.cone-targets")["effect"].asString)
        assertEquals("theatron:entity-targets", lifecycle("theatron:combat.cone-targets")["contract"].asString)
        for (entry in listOf("theatron:combat.filtered-cone", "theatron:combat.cone-targets")) {
            assertEquals(listOf("decimal", "1", "32"), bounds(entry, "rangeValue"), entry)
            assertEquals(listOf("decimal", "1", "180"), bounds(entry, "angleValue"), entry)
        }
        assertEquals(listOf("integer", "1", "16"), bounds("theatron:combat.filtered-cone", "maxTargetsValue"))
        assertEquals(listOf("decimal", "0.01", "2048"), bounds("theatron:combat.filtered-cone", "damageValue"))
        for (entry in listOf("theatron:combat.hit-effect", "theatron:combat.hit-knockback")) {
            assertEquals("at-most-once", lifecycle(entry)["effect"].asString)
            assertEquals("theatron:entity-effects", lifecycle(entry)["contract"].asString)
        }
        assertEquals(listOf("integer", "1", "1200"), bounds("theatron:combat.hit-effect", "durationTicksValue"))
        assertEquals(listOf("integer", "0", "4"), bounds("theatron:combat.hit-effect", "amplifierValue"))
        assertEquals(listOf("decimal", "0.1", "4"), bounds("theatron:combat.hit-knockback", "strengthValue"))
        // The charged thrust: charging and releasing each claim Content's charge; the thrust claims one World strike.
        for ((entry, contract) in listOf("theatron:combat.thrust-charge" to "theatron:item-thrusts",
                "theatron:combat.thrust-release" to "theatron:item-thrusts", "theatron:combat.thrust" to "theatron:entity-dash-strikes")) {
            assertEquals("at-most-once", lifecycle(entry)["effect"].asString, entry)
            assertEquals(contract, lifecycle(entry)["contract"].asString, entry)
        }
        assertEquals(listOf("integer", "1", "1200"), bounds("theatron:combat.thrust-charge", "chargeTicksValue"))
        assertEquals(listOf("decimal", "0", "1"), bounds("theatron:combat.thrust-charge", "minimumChargeValue"))
        assertEquals(listOf("integer", "1", "1200"), bounds("theatron:combat.thrust-charge", "maximumHoldValue"))
        assertEquals(listOf("decimal", "1", "32"), bounds("theatron:combat.thrust", "rangeValue"))
        assertEquals(listOf("decimal", "0.1", "4"), bounds("theatron:combat.thrust", "radiusValue"))
        assertEquals(listOf("decimal", "0", "2"), bounds("theatron:combat.thrust", "dashSpeedValue"))
        assertEquals(listOf("integer", "1", "16"), bounds("theatron:combat.thrust", "maxTargetsValue"))
        for (node in listOf("minimumDamageValue", "damageValue")) assertEquals(listOf("decimal", "0.01", "2048"), bounds("theatron:combat.thrust", node))
        for (node in listOf("minimumKnockbackValue", "knockbackValue")) assertEquals(listOf("decimal", "0", "16"), bounds("theatron:combat.thrust", node))
        fun constraints(entry: String) = entries.getValue(entry).getAsJsonArray("constraints").map { it.asJsonObject }
            .map { "${it["left"].asString} ${it["operator"].asString} ${it["right"].asString}" }
        assertEquals(listOf("chargeTicks less-or-equal maximumHold"), constraints("theatron:combat.thrust-charge"))
        assertEquals(listOf("minimumDamage less-or-equal damage", "minimumKnockback less-or-equal knockback"), constraints("theatron:combat.thrust"))
        // The projectile claims one Content launch; what its impact does is Content's and World's, never the package's.
        assertEquals("at-most-once", lifecycle("theatron:combat.projectile")["effect"].asString)
        assertEquals("theatron:item-explosives", lifecycle("theatron:combat.projectile")["contract"].asString)
        assertEquals(listOf("decimal", "0.05", "8"), bounds("theatron:combat.projectile", "speedValue"))
        assertEquals(listOf("decimal", "0", "4"), bounds("theatron:combat.projectile", "powerValue"))
        assertEquals(listOf("integer", "0", "1000000"), bounds("theatron:combat.projectile", "chargesValue"))
        // The launch pays its own charges: nothing is left for a program to spend a second time.
        assertEquals(listOf("out"), entries.getValue("theatron:combat.projectile").getAsJsonArray("ports").map { it.asJsonObject }
            .filter { it["direction"].asString == "output" }.map { it["id"].asString })
        val classes = mutableListOf<String>()
        ZipInputStream(Files.newInputStream(Path.of(System.getProperty("theatron.combatJar")))).use { jar ->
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

    @Test fun `combat cannot load without every exact contract it pins`() {
        val combat = artifact("combat")
        for (missing in listOf("healing", "bleeds", "lightning", "dash-strikes", "filtered-strikes", "targets", "effects", "combos", "thrusts", "explosives")) {
            val bindings = ModuleBindings(TestScheduler())
            if (missing != "thrusts") bindings.provideUnusedThrusts()
            if (missing != "explosives") bindings.provideUnusedExplosives()
            if (missing != "bleeds") bindings.provideUnusedBleeds()
            if (missing != "lightning") bindings.provideUnusedLightning()
            if (missing != "combos") bindings.provideUnusedCombos()
            if (missing != "healing") bindings.provide(healingKey, PlayerHealingContract { error("Loading must not heal") })
            bindings.provideStrikes(WorldEntityStrikesContract { error("Loading must not strike") })
            if (missing == "dash-strikes") bindings.revoke(WorldEntityDashStrikesContract.CAPABILITY.id())
            if (missing == "filtered-strikes") bindings.revoke(WorldEntityFilteredStrikesContract.CAPABILITY.id())
            if (missing == "effects") bindings.revoke(WorldEntityEffectsContract.CAPABILITY.id())
            if (missing != "targets") bindings.provide(targetsKey, WorldEntityTargetsContract { error("Loading must not select") })
            assertThrows(AdmissionException::class.java, { ExtensionLoader.load(listOf(combat), bindings.available()) }, missing)
        }
        val bindings = ModuleBindings(TestScheduler())
        bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(ContractKey(PlayerHealingContract.CAPABILITY.id(), "0.9.0", PlayerHealingContract::class.java),
            PlayerHealingContract { error("Wrong version cannot be invoked") })
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(combat), bindings.available()) }
        bindings.revoke(PlayerHealingContract.CAPABILITY.id())
        bindings.provide(healingKey, PlayerHealingContract { error("Loading must not heal") })
        assertEquals(1, ExtensionLoader.load(listOf(combat), bindings.available()).size)
    }

    @Test fun `lifeleech submits the smaller of amount and damage once and reports typed outcomes across retirement`() {
        val combat = artifact("combat")
        for ((configured, dealt) in listOf("4" to 2.5, "1.5" to Math.nextUp(7.0)))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (outcome in AbilityOutcome.entries) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<PlayerHealingContract.Request>()
            val completion = CompletableFuture<PlayerHealingContract.Healing>()
            bindings.provide(healingKey, PlayerHealingContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) })
            bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.lifeleech", "leech", player, amount(configured),
                    mapOf("theatron:combat.damage" to binary64(dealt)), outcomes::add)
                val requested = minOf(BigDecimal(configured).toDouble(), dealt)
                assertEquals(listOf(PlayerHealingContract.Request(player, requested)), requests)
                assertTrue(outcomes.isEmpty())
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(PlayerHealingContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                // The module, not the package, caps by missing health; the package reports what it was told.
                val restored = if (outcome == AbilityOutcome.APPLIED) requested / 2 else 0.0
                completion.complete(PlayerHealingContract.Healing(outcome, restored)); scheduler.advance(5)
                val label = "$configured/$retire/$outcome"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED) assertEquals(listOf(ExecutionOutcome.Completed("out",
                    mapOf("theatron:combat.healed" to binary64(restored)))), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.lifeleech-${outcome.code()}",
                    "Lifeleech did not heal: ${outcome.code()}")), outcomes, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `lifeleech rejects out of bound amounts and never claims a heal for a hit that dealt nothing`() {
        val combat = artifact("combat")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<PlayerHealingContract.Request>()
        bindings.provide(healingKey, PlayerHealingContract { request -> requests.add(request); error("Refused input must not heal") })
        bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            val configurations = listOf("0", "0.00", "0.009", "-1", "2048.000000001", "2049", "1e3", "abc", "").map(::amount) +
                listOf(JsonObject(), JsonObject().apply { addProperty("amount", 4) })
            for (configuration in configurations) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute("theatron:combat.lifeleech", "invalid", player, configuration,
                    mapOf("theatron:combat.damage" to binary64(3.0)), outcomes::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || outcomes.single() is ExecutionOutcome.Failed, configuration.toString())
            }
            for (dealt in listOf(0.0, -0.0, -3.0)) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:combat.lifeleech", "nothing", player, amount("4"),
                    mapOf("theatron:combat.damage" to binary64(dealt)), outcomes::add)
                scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Failed("combat.lifeleech-no-eligible-target",
                    "Lifeleech did not heal: no-eligible-target")), outcomes, dealt.toString())
            }
            assertTrue(requests.isEmpty())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `bleed ships bounded configuration and refuses an interval beyond its duration at activation`() {
        val entry = artifact("combat").manifest().getAsJsonArray("entries").map { it.asJsonObject }
            .single { it["id"].asString == "theatron:combat.bleed" }
        assertEquals("at-most-once", entry.getAsJsonObject("lifecycle")["effect"].asString)
        assertEquals("theatron:item-bleeds", entry.getAsJsonObject("lifecycle")["contract"].asString)
        assertEquals(JsonParser.parseString("""[{"schema":"settings","left":"interval","operator":"less-or-equal","right":"duration","message":"The interval cannot exceed the duration"}]"""),
            entry.getAsJsonArray("constraints"))
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<ItemBleedContract.Request>()
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(bleedKey, ItemBleedContract { request -> requests.add(request); error("Refused input must not bleed") })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            val victim = mapOf("theatron:combat.victim" to EntryValue.StringValue(UUID.randomUUID().toString()))
            for (config in listOf(bleedConfig(interval = 40, duration = 20), bleedConfig(interval = 19), bleedConfig(duration = 1201),
                    bleedConfig(chance = "1.01"), bleedConfig().apply { addProperty("damage", "0") })) {
                assertThrows(IllegalArgumentException::class.java, { host.execute("theatron:combat.bleed", "invalid",
                    UUID.randomUUID(), config, victim) {} }, config.toString())
            }
            assertTrue(requests.isEmpty()); assertEquals(0, host.instanceCount)
        }
    }

    @Test fun `bleed draws its chance once, claims the exact request and reports typed outcomes across retirement`() {
        val combat = artifact("combat")
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (outcome in listOf(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE,
                AbilityOutcome.DENIED, AbilityOutcome.FAILED)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<ItemBleedContract.Request>()
            val completion = CompletableFuture<ItemBleedContract.Bled>()
            bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            bindings.provide(bleedKey, ItemBleedContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val victim = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.bleed", "bleed", player, bleedConfig(),
                    mapOf("theatron:combat.victim" to EntryValue.StringValue(victim.toString())), outcomes::add)
                assertEquals(listOf(ItemBleedContract.Request(player, RuntimeResourceReference("theatron:item", "item:first"), victim,
                    2.5, 20, 100, "theatron:combat.bleed")), requests)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(ItemBleedContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(ItemBleedContract.Bled(outcome, false, "test")); scheduler.advance(5)
                val label = "$retire/$outcome"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED) assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.bleed-${outcome.code()}", "Bleed did not start: ${outcome.code()}")),
                    outcomes, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `a bleed's Extension scope outlives the execution that started it and ends with its generation and binding`() {
        val combat = artifact("combat")
        // Which host retirements end an effect that outlives its operation; the player's own lifecycle is the provider's.
        for ((retire, live) in listOf("none" to true, "player" to true, "handle" to true, "provider" to false,
                "pinned module" to false, "generation" to false)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val scopes = mutableListOf<java.util.function.BooleanSupplier>()
            val probes = mutableListOf<java.util.function.BooleanSupplier>()
            bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            // Content answers at once, as it does: the operation is over when the bleed has only started.
            bindings.provide(bleedKey, ItemBleedContract { _ ->
                scopes.add(EffectInvocation.captureScope()); probes.add(EffectInvocation.capture())
                EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(ItemBleedContract.Bled(AbilityOutcome.APPLIED, false, "started")))
            })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.bleed", "bleed", player, bleedConfig(),
                    mapOf("theatron:combat.victim" to EntryValue.StringValue(UUID.randomUUID().toString())), outcomes::add)
                scheduler.advance(5)
                assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes, retire); assertEquals(0, host.instanceCount, retire)
                assertFalse(probes.single().asBoolean, "$retire: the execution's authority ended with it")
                assertTrue(scopes.single().asBoolean, "$retire: the Extension scope outlives the execution that started the bleed")
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "handle" -> handle.close()
                    "provider" -> bindings.revoke(ItemBleedContract.CAPABILITY.id())
                    "pinned module" -> bindings.revoke(PlayerHealingContract.CAPABILITY.id())
                    "generation" -> host.close()
                }
                assertEquals(live, scopes.single().asBoolean, retire)
            }
        }
        assertTrue(EffectInvocation.captureScope().asBoolean, "outside any host call there is nothing to retire")
    }

    @Test fun `a missed chance or a malformed victim claims no bleed`() {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<ItemBleedContract.Request>()
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(bleedKey, ItemBleedContract { request -> requests.add(request); error("Must not bleed") })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            host.execute("theatron:combat.bleed", "missed", UUID.randomUUID(), bleedConfig(chance = "0"),
                mapOf("theatron:combat.victim" to EntryValue.StringValue(UUID.randomUUID().toString())), outcomes::add)
            scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Completed("missed")), outcomes)
            outcomes.clear()
            for (raw in listOf("not-a-uuid", "", UUID.randomUUID().toString().uppercase())) {
                host.execute("theatron:combat.bleed", "malformed", UUID.randomUUID(), bleedConfig(),
                    mapOf("theatron:combat.victim" to EntryValue.StringValue(raw)), outcomes::add)
                scheduler.advance(2)
            }
            assertEquals(List(3) { ExecutionOutcome.Failed("combat.bleed-no-eligible-target", "Bleed did not start: no-eligible-target") },
                outcomes)
            assertTrue(requests.isEmpty())
        }
    }

    @Test fun `lightning ships bounded configuration and refuses out of range settings at activation`() {
        val entry = artifact("combat").manifest().getAsJsonArray("entries").map { it.asJsonObject }
            .single { it["id"].asString == "theatron:combat.lightning" }
        assertEquals("at-most-once", entry.getAsJsonObject("lifecycle")["effect"].asString)
        assertEquals("theatron:world-lightning", entry.getAsJsonObject("lifecycle")["contract"].asString)
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<WorldLightningContract.Strike>()
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedBleeds(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(lightningKey, WorldLightningContract { request -> requests.add(request); error("Refused input must not strike") })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            for (config in listOf(lightningConfig(range = 0), lightningConfig(range = 33), lightningConfig(strikes = 0),
                    lightningConfig(strikes = 9), lightningConfig(spread = "-0.1"), lightningConfig(spread = "4.01"),
                    lightningConfig(mode = "thunder"), lightningConfig().apply { remove("mode") })) {
                assertThrows(IllegalArgumentException::class.java, { host.execute("theatron:combat.lightning", "invalid",
                    UUID.randomUUID(), config, emptyMap()) {} }, config.toString())
            }
            assertTrue(requests.isEmpty()); assertEquals(0, host.instanceCount)
        }
    }

    @Test fun `lightning claims the exact strike once and reports the strikes that stood across retirement`() {
        val combat = artifact("combat")
        for (mode in listOf("damaging", "visual"))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for ((outcome, landed) in listOf(AbilityOutcome.APPLIED to 3, AbilityOutcome.PARTIAL to 1, AbilityOutcome.CANCELLED to 0,
                AbilityOutcome.NO_ELIGIBLE_TARGET to 0, AbilityOutcome.STALE to 0, AbilityOutcome.DENIED to 0)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<WorldLightningContract.Strike>()
            val completion = CompletableFuture<WorldLightningContract.Struck>()
            bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedBleeds(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            bindings.provide(lightningKey, WorldLightningContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.lightning", "strike", player, lightningConfig(mode = mode), emptyMap(), outcomes::add)
                assertEquals(listOf(WorldLightningContract.Strike(player, 16, 3, 2.0, mode == "damaging", "theatron:combat.lightning")), requests)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldLightningContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(WorldLightningContract.Struck(outcome, landed, "test")); scheduler.advance(5)
                val label = "$mode/$retire/$outcome"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (landed > 0) assertEquals(listOf(ExecutionOutcome.Completed("out",
                    mapOf("theatron:combat.strikes" to EntryValue.IntegerValue(landed.toLong())))), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.lightning-${outcome.code()}",
                    "Lightning did not strike: ${outcome.code()}")), outcomes, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `cone claims one World strike and continues only when something landed, across retirement`() {
        val combat = artifact("combat")
        val reports = mapOf(
            AbilityOutcome.APPLIED to WorldEntityStrikesContract.Struck(AbilityOutcome.APPLIED, 3, 3, OptionalDouble.of(7.5), "all"),
            AbilityOutcome.PARTIAL to WorldEntityStrikesContract.Struck(AbilityOutcome.PARTIAL, 3, 1, OptionalDouble.of(2.5), "some")) +
            listOf(AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED)
                .associateWith { WorldEntityStrikesContract.Struck(it, if (it == AbilityOutcome.NO_ELIGIBLE_TARGET) 0 else 2, 0, OptionalDouble.empty(), "none ${it.code()}") }
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for ((outcome, report) in reports) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val strikes = mutableListOf<WorldEntityStrikesContract.Strike>()
            val completion = CompletableFuture<WorldEntityStrikesContract.Struck>()
            bindings.provide(healingKey, PlayerHealingContract { error("A cone never heals") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            bindings.provideStrikes(WorldEntityStrikesContract { request -> strikes.add(request); EffectOperation(UUID.randomUUID(), completion) })
            bindings.provide(targetsKey, WorldEntityTargetsContract { error("The strike selects for itself") })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.filtered-cone", "cone", player, cone(range = "12.5", angle = "75", maxTargets = 3),
                    mapOf("theatron:combat.excluded-target" to EntryValue.StringValue(player.toString())), outcomes::add)
                assertEquals(listOf(WorldEntityStrikesContract.Strike(player, EntityTargetShape.Cone(12.5, 75.0), 3, 2.5, "theatron:combat.filtered-cone")), strikes)
                assertTrue(outcomes.isEmpty())
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldEntityFilteredStrikesContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(report); scheduler.advance(5)
                val label = "$retire/$outcome"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED || outcome == AbilityOutcome.PARTIAL) assertEquals(listOf(ExecutionOutcome.Completed("out", mapOf(
                    "theatron:combat.hits" to EntryValue.IntegerValue(report.applied().toLong()),
                    "theatron:combat.dealt" to binary64(report.dealt().asDouble)))), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.filtered-cone-${outcome.code()}", report.detail())), outcomes, label)
                assertEquals(1, strikes.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `cone and its query refuse configuration beyond the bounds before any World call`() {
        val combat = artifact("combat")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val calls = mutableListOf<Any>()
        bindings.provide(healingKey, PlayerHealingContract { error("A cone never heals") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provideStrikes(WorldEntityStrikesContract { request -> calls.add(request); error("Refused configuration must not strike") })
        bindings.provide(targetsKey, WorldEntityTargetsContract { selection -> calls.add(selection); error("Refused configuration must not select") })
        GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            val strikes = listOf(cone(range = "0.99"), cone(range = "32.001"), cone(range = "64"), cone(range = "abc"),
                cone(angle = "0"), cone(angle = "0.5"), cone(angle = "180.01"), cone(angle = "360"),
                cone(maxTargets = 0), cone(maxTargets = 17), cone(maxTargets = null),
                cone(damage = "0"), cone(damage = "2048.5"), cone(damage = null), JsonObject())
            for (configuration in strikes) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute("theatron:combat.filtered-cone", "invalid", player, configuration, emptyMap(), outcomes::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || outcomes.single() is ExecutionOutcome.Failed, configuration.toString())
            }
            for (configuration in listOf(cone(range = "33", maxTargets = null, damage = null), cone(angle = "181", maxTargets = null, damage = null), JsonObject())) {
                val answer = runCatching { host.condition("theatron:combat.cone-targets", player, configuration, emptyMap()) }
                assertTrue(answer.isFailure || answer.getOrNull() == false, configuration.toString())
            }
            assertTrue(calls.isEmpty(), calls.toString())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `cone query asks World for one target with the same shape and claims nothing`() {
        val combat = artifact("combat")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val selections = mutableListOf<WorldEntityTargetsContract.Selection>()
        var answer = listOf<UUID>()
        bindings.provide(healingKey, PlayerHealingContract { error("A query never heals") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provideStrikes(WorldEntityStrikesContract { error("A query never strikes") })
        bindings.provide(targetsKey, WorldEntityTargetsContract { selection -> selections.add(selection); answer })
        GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            val configuration = cone(range = "32", angle = "180", maxTargets = null, damage = null)
            assertFalse(host.condition("theatron:combat.cone-targets", player, configuration, emptyMap()))
            answer = listOf(UUID.randomUUID())
            assertTrue(host.condition("theatron:combat.cone-targets", player, configuration, emptyMap()))
            assertEquals(List(2) { WorldEntityTargetsContract.Selection(player, EntityTargetShape.Cone(32.0, 180.0), 1) }, selections)
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `hit effect and knockback submit exact confirmed victims`() {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<WorldEntityEffectsContract.Request>()
        val results = ArrayDeque(listOf(WorldEntityEffectsContract.Result.DISPATCHED,
            WorldEntityEffectsContract.Result.DISPATCHED, WorldEntityEffectsContract.Result.TARGET_UNAVAILABLE))
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") })
        bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes()
        bindings.provideUnusedCombos(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provideEntityEffects(object : WorldEntityEffectsContract {
            override fun submit(request: WorldEntityEffectsContract.Request): EffectOperation<WorldEntityEffectsContract.Result> {
                requests.add(request)
                return EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(results.removeFirst()))
            }
            override fun damage(request: WorldEntityEffectsContract.Damage): EffectOperation<WorldEntityEffectsContract.Damaged> = error("Unexpected damage")
        })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID(); val victim = UUID.randomUUID()
            val values = mapOf("theatron:combat.victim" to EntryValue.StringValue(victim.toString()))
            val effect = JsonObject().apply { addProperty("effect", "minecraft:wither"); addProperty("durationTicks", 60); addProperty("amplifier", 2) }
            val knockback = JsonObject().apply { addProperty("strength", "1.5") }
            val outcomes = mutableListOf<ExecutionOutcome>()
            host.execute("theatron:combat.hit-effect", "effect", player, effect, values, outcomes::add)
            host.execute("theatron:combat.hit-knockback", "knockback", player, knockback, values, outcomes::add)
            host.execute("theatron:combat.hit-effect", "refused", player, effect, values, outcomes::add)
            scheduler.advance(2)
            assertEquals(listOf(
                WorldEntityEffectsContract.Potion(player, victim, "minecraft:wither", 60, 2),
                WorldEntityEffectsContract.Knockback(player, victim, 1.5),
                WorldEntityEffectsContract.Potion(player, victim, "minecraft:wither", 60, 2),
            ), requests)
            assertEquals(listOf(ExecutionOutcome.Completed("out"), ExecutionOutcome.Completed("out"),
                ExecutionOutcome.Failed("combat.hit-effect-refused", "Hit effect could not be applied")), outcomes)
        }
    }

    @Test fun `combo ships bounded configuration and refuses out of range settings at activation`() {
        val entry = artifact("combat").manifest().getAsJsonArray("entries").map { it.asJsonObject }
            .single { it["id"].asString == "theatron:combat.combo" }
        assertEquals("at-most-once", entry.getAsJsonObject("lifecycle")["effect"].asString)
        assertEquals("theatron:item-combos", entry.getAsJsonObject("lifecycle")["contract"].asString)
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<ItemComboContract.Request>()
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(comboKey, ItemComboContract { request -> requests.add(request); error("Refused input must not count") })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            for (config in listOf(comboConfig(hits = 1), comboConfig(hits = 17), comboConfig(window = 0), comboConfig(window = 1201),
                    comboConfig(horizontal = "-0.1"), comboConfig(horizontal = "16.01"), comboConfig(vertical = "16.5"))) {
                assertThrows(IllegalArgumentException::class.java, { host.execute("theatron:combat.combo", "invalid",
                    UUID.randomUUID(), config, comboValues()) {} }, config.toString())
            }
            assertTrue(requests.isEmpty()); assertEquals(0, host.instanceCount)
        }
    }

    @Test fun `combo claims the exact count once, finishes through its own port and reports refusals across retirement`() {
        val combat = artifact("combat")
        val reports = listOf(ItemComboContract.Counted(AbilityOutcome.APPLIED, 2, false, "counted"),
            ItemComboContract.Counted(AbilityOutcome.APPLIED, 3, true, "finished")) +
            listOf(AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED)
                .map { ItemComboContract.Counted(it, 0, false, "refused") }
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (counted in reports) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<ItemComboContract.Request>()
            val completion = CompletableFuture<ItemComboContract.Counted>()
            bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            bindings.provide(comboKey, ItemComboContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val victim = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.combo", "combo", player, comboConfig(), comboValues(victim), outcomes::add)
                assertEquals(listOf(ItemComboContract.Request(player, RuntimeResourceReference("theatron:item", "item:first"), victim,
                    3, 60, 2.0, 0.5, "theatron:combat.combo")), requests)
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(ItemComboContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(counted); scheduler.advance(5)
                val label = "$retire/${counted.outcome()}/${counted.finished()}"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (counted.outcome() == AbilityOutcome.APPLIED) assertEquals(listOf(ExecutionOutcome.Completed(
                    if (counted.finished()) "finished" else "out",
                    mapOf("theatron:combat.combo-count" to EntryValue.IntegerValue(counted.count().toLong())))), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.combo-${counted.outcome().code()}",
                    "Combo did not count the hit: ${counted.outcome().code()}")), outcomes, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    private val spear = RuntimeResourceReference("theatron:item", "item:spear")
    private fun spearConfig() = JsonObject().apply { add("item", JsonParser.parseString("""{"kind":"theatron:item","key":"item:spear"}""")) }
    private fun chargeConfig(chargeTicks: Int? = 12, minimumCharge: String? = "0.3", maximumHold: Int? = 60) = spearConfig().apply {
        chargeTicks?.let { addProperty("chargeTicks", it) }; minimumCharge?.let { addProperty("minimumCharge", it) }
        maximumHold?.let { addProperty("maximumHold", it) }
    }
    private fun details(source: String?) = mapOf("theatron:combat.details" to EntryValue.StructuredValue(ItemObservation.TYPE_ID,
        JsonObject().apply { source?.let { addProperty("sourceId", it) } }))
    private fun thrust(range: String = "3.5", radius: String = "0.5", maxTargets: Int? = 2, minimumDamage: String? = "1", damage: String? = "6",
                       minimumKnockback: String? = "0", knockback: String? = "0.5", dashSpeed: String? = null) = JsonObject().apply {
        addProperty("range", range); addProperty("radius", radius); maxTargets?.let { addProperty("maxTargets", it) }
        minimumDamage?.let { addProperty("minimumDamage", it) }; damage?.let { addProperty("damage", it) }
        minimumKnockback?.let { addProperty("minimumKnockback", it) }; knockback?.let { addProperty("knockback", it) }; dashSpeed?.let { addProperty("dashSpeed", it) }
    }
    private fun charge(value: Double) = mapOf("theatron:combat.charge" to binary64(value))

    @Test fun `charging and releasing each claim Content's charge once and continue only when applied, across retirement`() {
        val combat = artifact("combat")
        val cases = listOf(false to AbilityOutcome.APPLIED, false to AbilityOutcome.STALE, false to AbilityOutcome.DENIED,
            true to AbilityOutcome.APPLIED, true to AbilityOutcome.CANCELLED, true to AbilityOutcome.STALE, true to AbilityOutcome.DENIED)
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for ((release, outcome) in cases) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<Any>()
            val charged = CompletableFuture<ItemThrustContract.Charged>()
            val released = CompletableFuture<ItemThrustContract.Released>()
            bindings.provide(healingKey, PlayerHealingContract { error("A thrust never heals") })
            bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedExplosives()
            bindings.provide(thrustsKey, thrusts({ requests.add(it); EffectOperation(UUID.randomUUID(), charged) },
                { requests.add(it); EffectOperation(UUID.randomUUID(), released) }))
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val source = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = if (release) host.execute("theatron:combat.thrust-release", "release", player, spearConfig(), details(source.toString()), outcomes::add)
                    else host.execute("theatron:combat.thrust-charge", "charge", player, chargeConfig(), details(source.toString()), outcomes::add)
                assertEquals(listOf(if (release) ItemThrustContract.Release(player, spear, source)
                    else ItemThrustContract.Charge(player, spear, source, 12, 0.3, 60)), requests)
                assertTrue(outcomes.isEmpty())
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(ItemThrustContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                val detail = "test ${outcome.code()}"
                if (release) released.complete(ItemThrustContract.Released(outcome,
                    if (outcome == AbilityOutcome.APPLIED) OptionalDouble.of(0.75) else OptionalDouble.empty(), detail))
                else charged.complete(ItemThrustContract.Charged(outcome, outcome == AbilityOutcome.APPLIED, detail))
                scheduler.advance(5)
                val label = "$release/$retire/$outcome"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED) assertEquals(listOf(if (release)
                    ExecutionOutcome.Completed("out", mapOf("theatron:combat.charge" to binary64(0.75))) else ExecutionOutcome.Completed("out")), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.thrust-${if (release) "release" else "charge"}-${outcome.code()}", detail)),
                    outcomes, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `a hit that dealt nothing or a malformed victim never counts`() {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<ItemComboContract.Request>()
        bindings.provide(healingKey, PlayerHealingContract { error("Unexpected heal") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
        bindings.provide(comboKey, ItemComboContract { request -> requests.add(request); error("Must not count") })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            for (values in listOf(comboValues(damage = 0.0), comboValues(damage = -0.0), comboValues(raw = "not-a-uuid"),
                    comboValues(raw = UUID.randomUUID().toString().uppercase()))) {
                host.execute("theatron:combat.combo", "nothing", UUID.randomUUID(), comboConfig(), values, outcomes::add)
                scheduler.advance(2)
            }
            assertEquals(List(4) { ExecutionOutcome.Failed("combat.combo-no-eligible-target", "Combo did not count the hit: no-eligible-target") },
                outcomes)
            assertTrue(requests.isEmpty())
        }
    }

    @Test fun `charging or releasing without a current physical source claims nothing`() {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        bindings.provide(healingKey, PlayerHealingContract { error("A thrust never heals") })
        bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedThrusts(); bindings.provideUnusedCombos(); bindings.provideUnusedExplosives()
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            for (raw in listOf(null, "not-a-uuid", UUID.randomUUID().toString().uppercase())) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:combat.thrust-charge", "charge", UUID.randomUUID(), chargeConfig(), details(raw), outcomes::add)
                host.execute("theatron:combat.thrust-release", "release", UUID.randomUUID(), spearConfig(), details(raw), outcomes::add)
                scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Failed("combat.thrust-charge-stale", "A current physical Item observation is required"),
                    ExecutionOutcome.Failed("combat.thrust-release-stale", "A current physical Item observation is required")), outcomes, raw.toString())
            }
            assertEquals(0, host.instanceCount); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `thrust scales damage and knockback with the charge and claims one World strike, across retirement`() {
        val combat = artifact("combat")
        val reports = mapOf(
            AbilityOutcome.APPLIED to WorldEntityStrikesContract.Struck(AbilityOutcome.APPLIED, 2, 2, OptionalDouble.of(7.0), "all"),
            AbilityOutcome.PARTIAL to WorldEntityStrikesContract.Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(3.5), "some")) +
            listOf(AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED)
                .associateWith { WorldEntityStrikesContract.Struck(it, if (it == AbilityOutcome.NO_ELIGIBLE_TARGET) 0 else 2, 0, OptionalDouble.empty(), "none ${it.code()}") }
        // From the minimum at no charge to full at a full one: 1 to 6 damage and 0 to 0.5 knockback.
        val scaled = listOf(0.0 to (1.0 to 0.0), 0.5 to (3.5 to 0.25), 1.0 to (6.0 to 0.5))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for ((outcome, report) in reports)
        for ((value, expected) in if (retire == "none" && outcome == AbilityOutcome.APPLIED) scaled else scaled.subList(1, 2)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val strikes = mutableListOf<WorldEntityStrikesContract.Strike>()
            val completion = CompletableFuture<WorldEntityStrikesContract.Struck>()
            bindings.provide(healingKey, PlayerHealingContract { error("A thrust never heals") })
            bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedThrusts(); bindings.provideUnusedCombos(); bindings.provideUnusedExplosives()
            bindings.provideStrikes(WorldEntityStrikesContract { request -> strikes.add(request); EffectOperation(UUID.randomUUID(), completion) })
            bindings.provide(targetsKey, WorldEntityTargetsContract { error("The strike selects for itself") })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.thrust", "thrust", player, thrust(), charge(value), outcomes::add)
                assertEquals(listOf(WorldEntityStrikesContract.Strike(player, EntityTargetShape.Line(3.5, 0.5), 2, expected.first,
                    "theatron:combat.thrust", expected.second)), strikes, "charge $value")
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(WorldEntityDashStrikesContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                completion.complete(report); scheduler.advance(5)
                val label = "$retire/$outcome/$value"
                if (retire != "none") assertTrue(outcomes.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED || outcome == AbilityOutcome.PARTIAL) assertEquals(listOf(ExecutionOutcome.Completed("out", mapOf(
                    "theatron:combat.hits" to EntryValue.IntegerValue(report.applied().toLong()),
                    "theatron:combat.dealt" to binary64(report.dealt().asDouble)))), outcomes, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.thrust-${outcome.code()}", report.detail())), outcomes, label)
                assertEquals(1, strikes.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `explicit self dash scales with charge through its additive contract`() {
        for ((speed, released, expected) in listOf(Triple(0.0, 1.0, 0.0), Triple(1.0, 0.5, 0.5), Triple(2.0, 1.0, 2.0))) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            bindings.provide(healingKey, PlayerHealingContract { error("Unexpected healing") })
            bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes()
            bindings.provideUnusedThrusts(); bindings.provideUnusedCombos(); bindings.provideUnusedExplosives()
            bindings.revoke(WorldEntityDashStrikesContract.CAPABILITY.id())
            assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(artifact("combat")), bindings.available()) }
            val requests = mutableListOf<WorldEntityDashStrikesContract.Request>()
            bindings.provide(dashStrikesKey, WorldEntityDashStrikesContract { request ->
                requests.add(request)
                EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(WorldEntityStrikesContract.Struck(AbilityOutcome.APPLIED, 1, 1, OptionalDouble.of(1.0), "hit")))
            })
            GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:combat.thrust", "dash", UUID.randomUUID(), thrust(dashSpeed = speed.toString()), charge(released), outcomes::add)
                assertEquals(1, requests.size)
                assertEquals(expected, requests.single().dashSpeed())
                assertEquals(1.0 + 5.0 * released, requests.single().strike().amount())
                scheduler.advance(5)
                assertTrue(outcomes.single() is ExecutionOutcome.Completed)
            }
        }
    }

    @Test fun `thrust entries refuse configuration beyond the bounds and a charge outside 0 to 1 before any module call`() {
        val combat = artifact("combat")
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val calls = mutableListOf<Any>()
        bindings.provide(healingKey, PlayerHealingContract { error("A thrust never heals") }); bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedCombos(); bindings.provideUnusedExplosives()
        bindings.provideStrikes(WorldEntityStrikesContract { request -> calls.add(request); error("Refused configuration must not strike") })
        bindings.provide(targetsKey, WorldEntityTargetsContract { selection -> calls.add(selection); error("Refused configuration must not select") })
        bindings.provide(thrustsKey, thrusts({ calls.add(it); error("Refused configuration must not charge") },
            { calls.add(it); error("Refused configuration must not release") }))
        GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID()
            fun refused(entry: String, configuration: JsonObject, values: Map<String, EntryValue>) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute(entry, "invalid", player, configuration, values, outcomes::add) }.exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || outcomes.single() is ExecutionOutcome.Failed, "$entry $configuration")
            }
            val source = details(UUID.randomUUID().toString())
            for (configuration in listOf(chargeConfig(chargeTicks = 0), chargeConfig(chargeTicks = 1201), chargeConfig(maximumHold = 0),
                    chargeConfig(maximumHold = 1201), chargeConfig(chargeTicks = 61, maximumHold = 60), chargeConfig(minimumCharge = "-0.01"),
                    chargeConfig(minimumCharge = "1.01"), chargeConfig(chargeTicks = null), chargeConfig(minimumCharge = null),
                    chargeConfig(maximumHold = null), chargeConfig().apply { remove("item") }))
                refused("theatron:combat.thrust-charge", configuration, source)
            refused("theatron:combat.thrust-release", JsonObject(), source)
            for (configuration in listOf(thrust(range = "0.99"), thrust(range = "32.01"), thrust(radius = "0.09"), thrust(radius = "4.01"),
                    thrust(maxTargets = 0), thrust(maxTargets = 17), thrust(maxTargets = null), thrust(minimumDamage = "0"), thrust(damage = "2048.5"),
                    thrust(minimumDamage = "7"), thrust(damage = null), thrust(minimumKnockback = "-0.1"), thrust(knockback = "16.01"),
                    thrust(minimumKnockback = "1"), thrust(knockback = null), thrust(dashSpeed = "-0.1"), thrust(dashSpeed = "2.01"), JsonObject()))
                refused("theatron:combat.thrust", configuration, charge(1.0))
            for (value in listOf(-0.01, 1.01, 2048.0)) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:combat.thrust", "outside", player, thrust(), charge(value), outcomes::add)
                scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Failed("combat.thrust-failed", "The connected charge must be between 0 and 1")), outcomes, value.toString())
            }
            assertTrue(calls.isEmpty(), calls.toString())
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
        }
    }

    private val staff = RuntimeResourceReference("theatron:item", "item:staff")
    private fun projectileConfig(kind: String = "fireball", speed: String = "1.5", power: String? = "2", terrain: String? = "protected",
                                 charges: Int? = 3) = JsonObject().apply {
        add("item", JsonParser.parseString("""{"kind":"theatron:item","key":"item:staff"}""")); addProperty("kind", kind)
        addProperty("speed", speed); power?.let { addProperty("power", it) }; terrain?.let { addProperty("terrain", it) }
        charges?.let { addProperty("charges", it) }
    }

    @Test fun `the projectile claims one Content launch of the configured kind, which pays, and continues only when applied, across retirement`() {
        val combat = artifact("combat")
        val kinds = listOf("fireball" to ExplosiveProjectile.FIREBALL, "wither-skull" to ExplosiveProjectile.WITHER_SKULL,
            "charged-wither-skull" to ExplosiveProjectile.CHARGED_WITHER_SKULL)
        val outcomes = listOf(AbilityOutcome.APPLIED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.INSUFFICIENT_RESOURCE,
            AbilityOutcome.CANCELLED, AbilityOutcome.FAILED)
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (outcome in outcomes)
        for ((kind, expected) in if (retire == "none" && outcome == AbilityOutcome.APPLIED) kinds else kinds.take(1)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val requests = mutableListOf<ItemExplosiveContract.Launch>()
            val completion = CompletableFuture<ItemExplosiveContract.Launched>()
            bindings.provide(healingKey, PlayerHealingContract { error("A projectile never heals") })
            bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts()
            bindings.provide(explosivesKey, ItemExplosiveContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(combat), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val source = UUID.randomUUID()
                val results = mutableListOf<ExecutionOutcome>()
                val handle = host.execute("theatron:combat.projectile", "fire", player, projectileConfig(kind), details(source.toString()), results::add)
                assertEquals(listOf(ItemExplosiveContract.Launch(player, staff, source, expected, 1.5, 2.0, true, 3, "theatron:combat.projectile")), requests)
                assertTrue(results.isEmpty())
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke(ItemExplosiveContract.CAPABILITY.id())
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                val detail = "test ${outcome.code()}"
                completion.complete(ItemExplosiveContract.Launched(outcome, detail)); scheduler.advance(5)
                val label = "$retire/$outcome/$kind"
                if (retire != "none") assertTrue(results.isEmpty(), label)
                else if (outcome == AbilityOutcome.APPLIED) assertEquals(listOf(ExecutionOutcome.Completed("out")), results, label)
                else assertEquals(listOf(ExecutionOutcome.Failed("combat.projectile-${outcome.code()}", detail)), results, label)
                assertEquals(1, requests.size, label)
                assertEquals(0, host.instanceCount, label); assertEquals(0, host.ownedResources, label)
                assertEquals(0, host.pendingJobs, label); assertEquals(0, scheduler.pending, label)
            }
        }
    }

    @Test fun `the projectile refuses configuration beyond its bounds and claims nothing without a current source`() {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val requests = mutableListOf<ItemExplosiveContract.Launch>()
        bindings.provide(healingKey, PlayerHealingContract { error("A projectile never heals") })
        bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedStrikes(); bindings.provideUnusedCombos(); bindings.provideUnusedThrusts()
        bindings.provide(explosivesKey, ItemExplosiveContract { request -> requests.add(request)
            EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(ItemExplosiveContract.Launched(AbilityOutcome.APPLIED, "launched")))
        })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact("combat")), bindings.available()), scheduler, bindings, {}).use { host ->
            val player = UUID.randomUUID(); val source = UUID.randomUUID().toString()
            for (configuration in listOf(projectileConfig(speed = "0.04"), projectileConfig(speed = "8.01"), projectileConfig(power = "-0.1"),
                    projectileConfig(power = "4.01"), projectileConfig(power = null), projectileConfig(charges = -1),
                    projectileConfig(charges = 1_000_001), projectileConfig(kind = "arrow"), projectileConfig(terrain = "all"),
                    projectileConfig().apply { remove("item") }, projectileConfig().apply { remove("speed") },
                    projectileConfig().apply { remove("kind") })) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                val thrown = runCatching { host.execute("theatron:combat.projectile", "invalid", player, configuration, details(source), outcomes::add) }
                    .exceptionOrNull()
                scheduler.advance(2)
                assertTrue(thrown != null || outcomes.single() is ExecutionOutcome.Failed, configuration.toString())
            }
            assertTrue(requests.isEmpty(), "refused configuration never launches")
            for (raw in listOf(null, "not-a-uuid", UUID.randomUUID().toString().uppercase())) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:combat.projectile", "fire", player, projectileConfig(), details(raw), outcomes::add)
                scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Failed("combat.projectile-stale", "A current physical Item observation is required")), outcomes, raw.toString())
            }
            assertTrue(requests.isEmpty())
            // Terrain and charges are optional: none and zero, so the launch is free.
            val outcomes = mutableListOf<ExecutionOutcome>()
            host.execute("theatron:combat.projectile", "defaults", player, projectileConfig(kind = "wither-skull", terrain = null, charges = null),
                details(source), outcomes::add)
            scheduler.advance(2)
            assertEquals(listOf(ItemExplosiveContract.Launch(player, staff, UUID.fromString(source), ExplosiveProjectile.WITHER_SKULL, 1.5, 2.0,
                false, 0, "theatron:combat.projectile")), requests)
            assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
            assertEquals(0, host.instanceCount); assertEquals(0, scheduler.pending)
        }
    }

    @Test fun `verified hit program heals behind Item admission and only an applied heal reaches the Story write`() {
        for (outcome in listOf(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE)) {
            val subscriptions = mutableListOf<Consumer<ItemEventsContract.Occurrence>>()
            val admissions = mutableListOf<ItemInteractionContract.Request>()
            val heals = mutableListOf<PlayerHealingContract.Request>()
            FirstPartyStoryFixture(extraPackages = listOf("item", "combat")) { bindings ->
                bindings.provide(ContractKey(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION, ItemReadContract::class.java),
                    object : ItemReadContract {
                        override fun read(player: UUID, hand: ItemReadContract.Hand) = error("Unexpected held read")
                        override fun cooldownReady(key: com.apeyron.theatron.api.content.ItemCooldownKey) = error("Unexpected cooldown read")
                    })
                bindings.provide(ContractKey(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION, ItemEventsContract::class.java),
                    ItemEventsContract { kind, _, callback ->
                        assertEquals(ItemEventsContract.Kind.HIT, kind)
                        subscriptions.add(callback); Registration { subscriptions.remove(callback) }
                    })
                bindings.provide(ContractKey(ItemInteractionContract.CAPABILITY.id(), ItemInteractionContract.VERSION, ItemInteractionContract::class.java),
                    ItemInteractionContract { request ->
                        admissions.add(request)
                        EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(ItemInteractionContract.Result.ADMITTED))
                    })
                bindings.provide(ContractKey(ItemCooldownContract.CAPABILITY.id(), ItemCooldownContract.VERSION, ItemCooldownContract::class.java),
                    ItemCooldownContract { error("Unexpected cooldown") })
                bindings.provide(ContractKey(ItemProjectileContract.CAPABILITY.id(), ItemProjectileContract.VERSION, ItemProjectileContract::class.java),
                    ItemProjectileContract { error("Unexpected projectile") })
                bindings.provide(ContractKey(ItemInventoryContract.CAPABILITY.id(), ItemInventoryContract.VERSION, ItemInventoryContract::class.java),
                    ItemInventoryContract { error("Unexpected inventory change") })
                // Item 2.9.0 pins Content's custom block events 1.1.0 (Sprint 134 Tickets 05 and 10); this graph roots on none.
                bindings.provide(ContractKey(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY.id(),
                    com.apeyron.theatron.api.content.CustomBlockEventsContract.VERSION, com.apeyron.theatron.api.content.CustomBlockEventsContract::class.java),
                    com.apeyron.theatron.api.content.CustomBlockEventsContract { _, _, _ -> error("Unexpected custom block subscription") })
                // Item 2.10.0 also pins Content's furniture events 1.0.0; this graph roots on none.
                bindings.provide(ContractKey(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY.id(),
                    com.apeyron.theatron.api.content.FurnitureEventsContract.VERSION, com.apeyron.theatron.api.content.FurnitureEventsContract::class.java),
                    com.apeyron.theatron.api.content.FurnitureEventsContract { _, _, _ -> error("Unexpected furniture subscription") })
                bindings.provide(ContractKey(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY.id(),
                    com.apeyron.theatron.api.content.ItemChargeContract.VERSION, com.apeyron.theatron.api.content.ItemChargeContract::class.java),
                    com.apeyron.theatron.api.content.ItemChargeContract { error("Unexpected charge change") })
                bindings.provide(ContractKey(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY.id(),
                    com.apeyron.theatron.api.content.ItemExperienceContract.VERSION, com.apeyron.theatron.api.content.ItemExperienceContract::class.java),
                    com.apeyron.theatron.api.content.ItemExperienceContract { error("Unexpected bottling") })
                bindings.provideUnusedBleeds(); bindings.provideUnusedLightning(); bindings.provideUnusedCombos()
                bindings.provide(healingKey, PlayerHealingContract { request ->
                    heals.add(request)
                    EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(PlayerHealingContract.Healing(outcome,
                        if (outcome == AbilityOutcome.APPLIED) request.amount() else 0.0)))
                })
                bindings.provideUnusedStrikes(); bindings.provideUnusedThrusts(); bindings.provideUnusedExplosives()
            }.use { f ->
                f.writeCompletion.complete(StoryState.MutationResult(true, false, 1))
                val item = """{"kind":"theatron:item","key":"item:first"}"""
                val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["hit","use","leech","count"],"nodes":[
                    {"id":"hit","entryId":"theatron:item.hit","configuration":{"item":$item},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
                    {"id":"use","entryId":"theatron:item.use","configuration":{"item":$item,"bindingId":"leech"},"execution":[{"output":"out","node":"leech","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"hit","output":"details"}]},
                    {"id":"leech","entryId":"theatron:combat.lifeleech","configuration":{"amount":"4"},"execution":[{"output":"out","node":"count","input":"in"}],"inputs":[{"context":"theatron:combat.damage","node":"hit","output":"damage"}]},
                    {"id":"count","entryId":"theatron:story.integer-add","configuration":{"variable":{"kind":"theatron:variable.integer","key":"story:leeches"},"value":1},"execution":[],"inputs":[]}
                ]}""").asJsonObject
                for (raw in graph.getAsJsonArray("nodes")) raw.asJsonObject.apply {
                    addProperty("revision", 1); addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue(get("entryId").asString)))
                }
                val program = f.host.prepareGraph("lifeleech", graph)
                program.stage(); program.activate()
                val player = UUID.randomUUID(); val source = UUID.randomUUID(); val victim = UUID.randomUUID()
                val ref = RuntimeResourceReference("theatron:item", "item:first")
                val location = WorldLocation(player, 1.0, 64.0, 2.0, 0f, 0f)
                subscriptions.single().accept(ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, player,
                    ItemReadContract.Snapshot(ref, "minecraft:iron_sword", 1, "deployment-1"), Optional.of(ItemEventsContract.Slot.MAIN_HAND),
                    Optional.empty(), Optional.of(ItemEventsContract.Entity(victim, location, true)), location,
                    Optional.of(source), OptionalDouble.of(7.0)))
                f.scheduler.advance(10)
                assertEquals(listOf(ItemInteractionContract.Request(player, ref, "leech", source)), admissions, outcome.name)
                assertEquals(listOf(PlayerHealingContract.Request(player, 4.0)), heals, outcome.name)
                if (outcome == AbilityOutcome.APPLIED) {
                    val write = f.writes.single()
                    assertEquals(player, write.playerId()); assertEquals("story:leeches", write.variable().key())
                    assertEquals(StoryState.MutationOperation.ADD, write.operation()); assertEquals(StoryValues.IntegerValue(1), write.operand())
                } else assertTrue(f.writes.isEmpty(), outcome.name)
                program.close()
                assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
            }
        }
    }
}
