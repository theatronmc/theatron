package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.flow.GameplayEventSink
import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.api.player.PlayerReadContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.function.BiConsumer

/** The graphs the engine compiles for a scoped Flow, run on the verified packages from both scoped roots. */
class ScopedPlayerActionProgramTest {
    private val player = UUID.randomUUID()
    private val location = WorldLocation(UUID.randomUUID(), 4.5, 70.0, -2.5, 90f, 10f)
    private val checkpoint = RuntimeResourceReference("theatron:world-point", "point:checkpoint")

    private class Action(val entry: String, val configuration: String, val located: Boolean = false)

    private val actions = mapOf(
        "action.player-actionbar" to Action("theatron:player.actionbar", """{"text":"Welcome"}"""),
        "action.player-title" to Action("theatron:player.title", """{"title":"Welcome","subtitle":""}"""),
        "action.particle" to Action("theatron:world.particles", """{"particle":"FLAME","count":1}""", located = true),
        "action.damage" to Action("theatron:player.damage", """{"amount":"1"}"""),
        "action.heal" to Action("theatron:player.heal", """{"amount":"1"}"""),
        "action.knockback" to Action("theatron:player.velocity", """{"x":"0","y":"0.4","z":"0"}"""),
        "action.velocity" to Action("theatron:player.velocity", """{"x":"0","y":"0","z":"0"}"""),
        "action.visual-lightning" to Action("theatron:world.visual-lightning", "{}", located = true),
        "action.projectile" to Action("theatron:player.projectile", """{"projectile":"arrow"}"""),
        "action.player-take-item" to Action("theatron:player.take-item", """{"itemKey":"minecraft:stone","amount":1}"""),
        "action.player-checkpoint" to Action("theatron:player.checkpoint",
            """{"point":{"kind":"theatron:world-point","key":"point:checkpoint"}}"""))

    private val expectedPlayerRequests = mapOf(
        "action.player-actionbar" to PlayerEffectsContract.ActionBar(player, "Welcome"),
        "action.player-title" to PlayerEffectsContract.Title(player, "Welcome", ""),
        "action.damage" to PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.DAMAGE, 1.0),
        "action.heal" to PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.HEAL, 1.0),
        "action.knockback" to PlayerEffectsContract.Velocity(player, 0.0, 0.4, 0.0),
        "action.velocity" to PlayerEffectsContract.Velocity(player, 0.0, 0.0, 0.0),
        "action.projectile" to PlayerEffectsContract.Projectile(player, PlayerEffectsContract.ProjectileKind.ARROW),
        "action.player-take-item" to PlayerEffectsContract.TakeItem(player, "minecraft:stone", 1),
        "action.player-checkpoint" to PlayerEffectsContract.Checkpoint(player, checkpoint))

    private val expectedWorldRequests = mapOf(
        "action.particle" to WorldEffectsContract.Particles(player, location, "FLAME", 1),
        "action.visual-lightning" to WorldEffectsContract.Lightning(player, location))

    private fun artifact(name: String) = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
        HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))

    private fun graph(entries: Map<String, JsonObject>, root: String, action: Action): JsonObject {
        val location = if (action.located) """{"context":"theatron:world.location","node":"called","output":"origin"}""" else ""
        val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["called","action"],"nodes":[
            {"id":"called","entryId":"$root","revision":1,"configuration":{},"execution":[{"output":"out","node":"action","input":"in"}],"inputs":[]},
            {"id":"action","entryId":"${action.entry}","revision":1,"configuration":${action.configuration},"execution":[],"inputs":[$location]}
        ]}""").asJsonObject
        graph.getAsJsonArray("nodes").forEach { it.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(it.asJsonObject["entryId"].asString))) }
        return graph
    }

    /** What ScopedWorkflowExecutor hands the root of a scoped workflow. */
    private fun occurrence(npc: Boolean): EventOccurrence {
        val values = mutableMapOf<String, EntryValue>()
        for (key in listOf("playername", "playeruuid", "worldname", "ownerlabel", "ownerkey"))
            values["theatron:gameplay.$key"] = EntryValue.StringValue("owner")
        values["theatron:gameplay.x"] = EntryValue.IntegerValue(4); values["theatron:gameplay.y"] = EntryValue.IntegerValue(70)
        values["theatron:gameplay.z"] = EntryValue.IntegerValue(-3)
        values["theatron:gameplay.origin"] = EntryValue.StructuredValue(WorldLocation.TYPE_ID, location.toJson())
        if (npc) values["theatron:gameplay.npc"] = EntryValue.ReferenceValue("theatron:npc", "placement:guard")
        return EventOccurrence(player, "out", values)
    }

    @Test fun `every player action runs after the NPC and the region roots and acknowledges before continuing`() {
        val artifacts = listOf("gameplay", "player", "world").map(::artifact)
        val entries = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { entry -> entry.asJsonObject } }.associateBy { it["id"].asString }
        for (root in listOf("theatron:gameplay.called", "theatron:gameplay.npc-called")) for ((type, action) in actions) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val playerRequests = mutableListOf<PlayerEffectsContract.Request>(); val worldRequests = mutableListOf<WorldEffectsContract.Request>()
            val playerCompletion = CompletableFuture<PlayerEffectsContract.Result>(); val worldCompletion = CompletableFuture<WorldEffectsContract.Result>()
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
                override fun message(playerId: UUID, message: String) { error("No message in this graph") }
            })
            bindings.provide(ContractKey(GameplayEventSink.CAPABILITY.id(), GameplayEventSink.VERSION, GameplayEventSink::class.java), GameplayEventSink { })
            bindings.provide(ContractKey("theatron:player-queries", "2.1.0", PlayerReadContract::class.java), object : PlayerReadContract {
                override fun hasPermission(player: UUID, permission: String): Boolean = error("No permission read")
                override fun health(player: UUID): Double = error("No health read")
                override fun name(player: UUID): String = error("No name read")
            })
            bindings.providePlayerEffects { request -> playerRequests.add(request); EffectOperation(UUID.randomUUID(), playerCompletion) }
            bindings.provide(ContractKey(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION, WorldEffectsContract::class.java),
                WorldEffectsContract { request -> worldRequests.add(request); EffectOperation(UUID.randomUUID(), worldCompletion) })
            bindings.worldReads { java.util.Optional.empty() }
            bindings.unusedEntityEffects()
            GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, { fail<Unit>("$root $type: ${it.code}") }).use { host ->
                val program = host.prepareGraph("scoped:" + UUID.randomUUID(), graph(entries, root, action))
                program.stageForInvocation(); program.activate()
                val result = program.invoke("called", occurrence(root.endsWith("npc-called"))).toCompletableFuture()
                scheduler.advance(2)
                assertFalse(result.isDone, "$root $type must wait for the module outcome")
                assertEquals(expectedPlayerRequests[type]?.let { listOf(it) } ?: emptyList<PlayerEffectsContract.Request>(), playerRequests, "$root $type")
                assertEquals(expectedWorldRequests[type]?.let { listOf(it) } ?: emptyList<WorldEffectsContract.Request>(), worldRequests, "$root $type")
                playerCompletion.complete(PlayerEffectsContract.Result.APPLIED); worldCompletion.complete(WorldEffectsContract.Result.APPLIED)
                scheduler.advance(2)
                assertTrue(result.isDone && result.join(), "$root $type must complete after the acknowledgement")
                program.close()
            }
        }
    }
}
