package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.api.player.PlayerReadContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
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
import java.util.function.BiConsumer

class FirstPartyPlayerTest {
    private class Fixture(withLogic: Boolean = false) : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val listeners = linkedSetOf<BiConsumer<UUID, String>>()
        val messages = mutableListOf<Pair<UUID, String>>()
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val permissionReads = mutableListOf<Pair<UUID, String>>()
        var permissionRead: (UUID, String) -> Boolean = { _, _ -> error("Unexpected permission read") }
        val healthReads = mutableListOf<UUID>()
        var healthRead: (UUID) -> Double = { error("Unexpected health read") }
        val nameReads = mutableListOf<UUID>()
        var nameRead: (UUID) -> String = { error("Unexpected name read") }
        val artifact = ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.playerJar")), JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.playerRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val effects = mutableListOf<com.apeyron.theatron.api.player.PlayerEffectsContract.Request>()
        val effectCompletion = java.util.concurrent.CompletableFuture<com.apeyron.theatron.api.player.PlayerEffectsContract.Result>()
        val host: GenerationHost
        val artifacts = listOf(artifact) + if (withLogic) listOf(ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.logicJar")), JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.logicRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))) else emptyList()
        val entries = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { entry -> entry.asJsonObject } }
            .associateBy { it["id"].asString }
        init {
            bindings.provide(ContractKey("theatron:player-queries", "2.1.0", PlayerReadContract::class.java),
                object : PlayerReadContract {
                    override fun hasPermission(player: UUID, permission: String): Boolean {
                        permissionReads.add(player to permission)
                        return permissionRead(player, permission)
                    }
                    override fun health(player: UUID): Double {
                        healthReads.add(player)
                        return healthRead(player)
                    }
                    override fun name(player: UUID): String {
                        nameReads.add(player)
                        return nameRead(player)
                    }
                })
            bindings.providePlayerEffects { request -> effects.add(request); EffectOperation(UUID.randomUUID(), effectCompletion) }
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>): Registration {
                    listeners.add(listener); return Registration { listeners.remove(listener) }
                }
                override fun message(playerId: UUID, message: String) { messages.add(playerId to message) }
            })
            host = GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, diagnostics::add)
        }
        fun plan(provider: Boolean): JsonObject {
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","message"],"nodes":[
                {"id":"arrival","entryId":"theatron:player.join","revision":1,"configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                {"id":"message","entryId":"theatron:player.message","revision":1,"configuration":{},"execution":[],"inputs":[]}
            ]}""").asJsonObject
            val message = graph.getAsJsonArray("nodes")[1].asJsonObject
            if (provider) message.getAsJsonArray("inputs").add(JsonParser.parseString("""{"context":"theatron:player.message_text","node":"arrival","output":"name"}"""))
            else message.getAsJsonObject("configuration").addProperty("message", "<red>Literal welcome</red>")
            for (node in graph.getAsJsonArray("nodes")) node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(node.asJsonObject["entryId"].asString)))
            return graph
        }
        override fun close() { host.close() }
    }

    private fun permissionPlan(f: Fixture, connected: Boolean): JsonObject {
        val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","branch","allowed","denied"],"nodes":[
            {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
            {"id":"permission","entryId":"theatron:player.has-permission","configuration":{},"execution":[],"inputs":[]},
            {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"allowed","input":"in"},{"output":"no","node":"denied","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"permission","output":"result"}]},
            {"id":"allowed","entryId":"theatron:player.message","configuration":{"message":"Allowed"},"execution":[],"inputs":[]},
            {"id":"denied","entryId":"theatron:player.message","configuration":{"message":"Denied"},"execution":[],"inputs":[]}
        ]}""").asJsonObject
        val permission = graph.getAsJsonArray("nodes")[1].asJsonObject
        if (connected) permission.getAsJsonArray("inputs").add(JsonParser.parseString(
            """{"context":"theatron:player.permission","node":"arrival","output":"name"}"""))
        else permission.getAsJsonObject("configuration").addProperty("permission", " Mixed:permission / * ")
        graph.getAsJsonArray("nodes").forEach { raw -> raw.asJsonObject.apply {
            addProperty("revision", 1)
            addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue(get("entryId").asString)))
        } }
        return graph
    }

    @Test fun `verified permission condition reads literal and connected text and selects both branches`() {
        for (connected in listOf(false, true)) Fixture(withLogic = true).use { f ->
            assertEquals("9.6.1", f.artifact.version)
            val player = UUID.randomUUID()
            var allowed = true
            f.permissionRead = { _, _ -> allowed }
            val program = f.host.prepareGraph("permission", permissionPlan(f, connected))
            program.stage(); program.activate()
            val listener = f.listeners.single()
            for (answer in listOf(true, false)) {
                allowed = answer
                listener.accept(player, "connected.permission")
                f.scheduler.advance(10)
            }
            assertEquals(listOf(player to "Allowed", player to "Denied"), f.messages)
            assertEquals(List(2) { player to if (connected) "connected.permission" else " Mixed:permission / * " }, f.permissionReads)
            assertTrue(f.effects.isEmpty()); assertTrue(f.diagnostics.isEmpty())
            assertEquals(0, program.occurrenceCount)
        }
    }

    @Test fun `permission read failure and reentrant provider revocation never select a downstream branch`() {
        for (revoke in listOf(false, true)) Fixture(withLogic = true).use { f ->
            val player = UUID.randomUUID()
            f.permissionRead = { _, _ ->
                if (!revoke) error("Permission provider unavailable")
                f.bindings.revoke("theatron:player-queries")
                true
            }
            val program = f.host.prepareGraph("permission-failure", permissionPlan(f, false))
            program.stage(); program.activate()
            val listener = f.listeners.single()
            listener.accept(player, "ignored")
            f.scheduler.advance(10)
            assertEquals(listOf(player to " Mixed:permission / * "), f.permissionReads)
            assertTrue(f.messages.isEmpty(), "Unavailable read must not become either allowed or denied")
            assertTrue(f.effects.isEmpty()); assertEquals(0, program.occurrenceCount)
            if (revoke) {
                assertFalse(f.host.active); assertTrue(program.closed); assertTrue(f.listeners.isEmpty())
                listener.accept(player, "late"); f.scheduler.advance(5)
                assertEquals(1, f.permissionReads.size); assertTrue(f.messages.isEmpty())
            } else {
                assertTrue(f.diagnostics.isNotEmpty())
                f.permissionRead = { _, _ -> true }
                listener.accept(player, "retry"); f.scheduler.advance(10)
                assertEquals(listOf(player to "Allowed"), f.messages)
            }
        }
    }
    private fun healthPlan(f: Fixture, operator: String, threshold: String = "7.25"): JsonObject {
        val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","branch","matched","unmatched"],"nodes":[
            {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
            {"id":"health","entryId":"theatron:player.health","configuration":{},"execution":[],"inputs":[]},
            {"id":"threshold","entryId":"theatron:logic.binary64","configuration":{"value":"$threshold"},"execution":[],"inputs":[]},
            {"id":"comparison","entryId":"theatron:logic.compare_binary64","configuration":{"operator":"$operator"},"execution":[],"inputs":[{"context":"theatron:logic.compare_left","node":"health","output":"result"},{"context":"theatron:logic.compare_right","node":"threshold","output":"result"}]},
            {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"matched","input":"in"},{"output":"no","node":"unmatched","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"comparison","output":"result"}]},
            {"id":"matched","entryId":"theatron:player.message","configuration":{"message":"Matched"},"execution":[],"inputs":[]},
            {"id":"unmatched","entryId":"theatron:player.message","configuration":{"message":"Unmatched"},"execution":[],"inputs":[]}
        ]}""").asJsonObject
        graph.getAsJsonArray("nodes").forEach { raw -> raw.asJsonObject.apply {
            addProperty("revision", 1)
            addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue(get("entryId").asString)))
        } }
        return graph
    }

    @Test fun `verified player name and uuid values are typed reads, never spliced text`() {
        Fixture().use { f ->
            assertEquals("9.6.1", f.artifact.version)
            val player = UUID.randomUUID()
            f.nameRead = { "Steve" }
            assertEquals(EntryValue.StringValue("Steve"), f.host.value("theatron:player.name", player, JsonObject(), emptyMap()))
            assertEquals(EntryValue.StringValue(player.toString()), f.host.value("theatron:player.uuid", player, JsonObject(), emptyMap()))
            assertEquals(listOf(player), f.nameReads)
            assertTrue(f.effects.isEmpty()); assertTrue(f.diagnostics.isEmpty())
            val name = f.entries.getValue("theatron:player.name")
            assertEquals("value", name["family"].asString)
            assertEquals("string", name.getAsJsonArray("ports").single().asJsonObject["type"].asJsonObject["kind"].asString)
            assertEquals("value", f.entries.getValue("theatron:player.uuid")["family"].asString)
        }
    }

    @Test fun `raw health beyond nine fractional digits is not rounded across comparison boundary`() {
        for ((operator, expected) in listOf("lte" to "Unmatched", "gt" to "Matched")) Fixture(withLogic = true).use { f ->
            val player = UUID.randomUUID()
            f.healthRead = { 7.1234567891 }
            val program = f.host.prepareGraph("precise-health-$operator", healthPlan(f, operator, "7.123456789"))
            program.stage(); program.activate()
            f.listeners.single().accept(player, "Player"); f.scheduler.advance(10)
            assertEquals(listOf(player to expected), f.messages, "Raw health must retain its relation to the exact threshold")
            assertEquals(listOf(player), f.healthReads)
            assertTrue(f.diagnostics.isEmpty()); assertTrue(f.effects.isEmpty())
            assertEquals(0, program.occurrenceCount)
        }
    }

    @Test fun `verified raw health feeds all four binary64 comparison boundaries`() {
        val expectations = mapOf(
            "lt" to listOf("Matched", "Unmatched", "Unmatched"),
            "lte" to listOf("Matched", "Matched", "Unmatched"),
            "gt" to listOf("Unmatched", "Unmatched", "Matched"),
            "gte" to listOf("Unmatched", "Matched", "Matched"))
        for ((operator, expected) in expectations) Fixture(withLogic = true).use { f ->
            assertEquals("9.6.1", f.artifact.version)
            val player = UUID.randomUUID()
            val program = f.host.prepareGraph("health-$operator", healthPlan(f, operator))
            program.stage(); program.activate()
            for (health in listOf(7.0, 7.25, 7.5)) {
                f.healthRead = { health }
                f.listeners.single().accept(player, "Player"); f.scheduler.advance(10)
            }
            assertEquals(expected.map { player to it }, f.messages)
            assertEquals(List(3) { player }, f.healthReads)
            assertTrue(f.permissionReads.isEmpty()); assertTrue(f.effects.isEmpty()); assertTrue(f.diagnostics.isEmpty())
            assertEquals(0, program.occurrenceCount)
        }
    }

    @Test fun `health failure and reentrant revocation suppress both branches without synthesizing zero`() {
        for (revoke in listOf(false, true)) Fixture(withLogic = true).use { f ->
            val player = UUID.randomUUID()
            f.healthRead = {
                if (!revoke) error("Health provider unavailable")
                f.bindings.revoke("theatron:player-queries")
                7.0
            }
            val program = f.host.prepareGraph("health-failure", healthPlan(f, "lt"))
            program.stage(); program.activate()
            val listener = f.listeners.single()
            listener.accept(player, "Player"); f.scheduler.advance(10)
            assertEquals(listOf(player), f.healthReads)
            assertTrue(f.messages.isEmpty()); assertTrue(f.effects.isEmpty())
            assertEquals(0, program.occurrenceCount)
            if (revoke) {
                assertFalse(f.host.active); assertTrue(program.closed); assertTrue(f.listeners.isEmpty())
                listener.accept(player, "Late"); f.scheduler.advance(5)
                assertEquals(listOf(player), f.healthReads); assertTrue(f.messages.isEmpty())
            } else {
                assertTrue(f.diagnostics.isNotEmpty())
                f.healthRead = { 7.0 }
                listener.accept(player, "Recovered"); f.scheduler.advance(10)
                assertEquals(listOf(player to "Matched"), f.messages)
                assertEquals(listOf(player, player), f.healthReads)
            }
        }
    }

    @Test fun `player effect entries construct typed requests and wait for the module outcome`() {
        val position = com.apeyron.theatron.api.world.WorldLocation(UUID.randomUUID(), 1.25, 65.0, 2.5, 90f, -12f)
        val cases = listOf(
            Triple("teleport-location", "{}", emptyMap()),
            Triple("give-item", """{"itemKey":"minecraft:diamond","amount":2}""", mapOf("amount" to 2L)),
            Triple("give-experience", """{"mode":"levels","amount":3}""", mapOf("amount" to 3L)),
            Triple("potion", """{"effectKey":"minecraft:speed","durationSeconds":30,"amplifier":2,"particles":false}""", mapOf("durationseconds" to 30L, "amplifier" to 2L)),
            Triple("sound", """{"soundKey":"minecraft:entity.player.levelup","volume":"0.5","pitch":"1.5"}""", emptyMap()),
            Triple("command", """{"command":"say Hello","sender":"console"}""", emptyMap()),
            Triple("teleport-point", """{"point":{"kind":"theatron:world-point","key":"spawn:town"}}""", emptyMap()))
        for ((id, json, values) in cases) for (accepted in listOf(true, false)) Fixture().use { f ->
            val player = UUID.randomUUID(); val outcomes = mutableListOf<ExecutionOutcome>()
            val inputs: Map<String, EntryValue> = values.mapKeys { "theatron:player.${it.key}" }.mapValues { EntryValue.IntegerValue(it.value) }
                .let { if (id == "command") it + ("theatron:player.command_text" to EntryValue.StringValue("say Hello"))
                    else if (id == "give-item") it + ("theatron:player.item_key" to EntryValue.StringValue("minecraft:diamond"))
                    else if (id == "potion") it + ("theatron:player.effectkey" to EntryValue.StringValue("minecraft:speed"))
                    else if (id == "sound") it + mapOf("theatron:player.soundkey" to EntryValue.StringValue("minecraft:entity.player.levelup"), "theatron:player.volume" to EntryValue.DecimalValue("0.5"), "theatron:player.pitch" to EntryValue.DecimalValue("1.5"))
                    else if (id == "teleport-location") it + ("theatron:player.location" to EntryValue.StructuredValue(com.apeyron.theatron.api.world.WorldLocation.TYPE_ID, position.toJson())) else it }
            f.host.execute("theatron:player.$id", "effect", player, JsonParser.parseString(json).asJsonObject.also {
                if (id == "sound") it.remove("soundKey")
                if (id == "potion") it.remove("effectKey")
            }, inputs, outcomes::add)
            assertTrue(outcomes.isEmpty()); assertEquals(player, f.effects.single().playerId())
            when (val request = f.effects.single()) {
                is com.apeyron.theatron.api.player.PlayerEffectsContract.Item -> { assertEquals("minecraft:diamond", request.itemKey()); assertEquals(2, request.amount()) }
                is com.apeyron.theatron.api.player.PlayerEffectsContract.Experience -> assertEquals(3, request.amount())
                is com.apeyron.theatron.api.player.PlayerEffectsContract.Potion -> { assertEquals(30, request.durationSeconds()); assertFalse(request.particles()) }
                is com.apeyron.theatron.api.player.PlayerEffectsContract.Sound -> assertEquals(.5f, request.volume())
                is com.apeyron.theatron.api.player.PlayerEffectsContract.Command -> assertTrue(request.asConsole())
                is com.apeyron.theatron.api.player.PlayerEffectsContract.TeleportPoint -> assertEquals("spawn:town", request.point().key())
                is com.apeyron.theatron.api.player.PlayerEffectsContract.TeleportLocation -> assertEquals(position, request.location())
                else -> fail("Unexpected player operation: $request")
            }
            f.effectCompletion.complete(if (accepted) com.apeyron.theatron.api.player.PlayerEffectsContract.Result.APPLIED else com.apeyron.theatron.api.player.PlayerEffectsContract.Result.REJECTED)
            f.scheduler.advance(2)
            if (accepted) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        }
    }

    @Test fun `formatted message is an explicit typed operation and continues only after module acceptance`() {
        for (accepted in listOf(true, false)) Fixture().use { f ->
            val player = UUID.randomUUID()
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:player.formatted-message", "formatted", player, JsonObject(),
                mapOf("theatron:player.message_text" to EntryValue.StringValue("<gold>Charged</gold>")), outcomes::add)
            assertEquals(listOf(PlayerEffectsContract.FormattedMessage(player, "<gold>Charged</gold>")), f.effects)
            assertTrue(f.messages.isEmpty(), "Formatting must not silently use the literal message contract")
            assertTrue(outcomes.isEmpty())
            f.effectCompletion.complete(if (accepted) PlayerEffectsContract.Result.APPLIED else PlayerEffectsContract.Result.REJECTED)
            f.scheduler.advance(2)
            if (accepted) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        }
    }

    @Test fun `sound descriptor preserves omitted category and refuses unknown authoring values`() {
        Fixture().use { f ->
            val nodes = f.entries.getValue("theatron:player.sound").getAsJsonObject("configuration").getAsJsonArray("nodes")
            val category = nodes.single { it.asJsonObject["id"].asString == "categoryValue" }.asJsonObject
            assertEquals("master", category["default"].asString)
            assertEquals(listOf("master", "music", "records", "weather", "blocks", "hostile", "neutral", "players", "ambient", "voice"),
                category.getAsJsonArray("values").map { it.asString })
            val field = nodes.single { it.asJsonObject["id"].asString == "settings" }.asJsonObject.getAsJsonArray("fields")
                .single { it.asJsonObject["key"].asString == "category" }.asJsonObject
            assertFalse(field["required"].asBoolean)
            val player = UUID.randomUUID()
            val inputs = mapOf("theatron:player.soundkey" to EntryValue.StringValue("theatron:items.charged"),
                "theatron:player.volume" to EntryValue.DecimalValue("1"), "theatron:player.pitch" to EntryValue.DecimalValue("1"))
            for (invalid in listOf("unknown", "", "record", "MUSIC")) {
                assertThrows(Exception::class.java) {
                    f.host.execute("theatron:player.sound", "invalid", player,
                        JsonObject().apply { addProperty("category", invalid) }, inputs) {}
                }
                assertTrue(f.effects.isEmpty())
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:player.sound", "saved", player, JsonObject(), inputs, outcomes::add)
            assertEquals(listOf(PlayerEffectsContract.Sound(player, "theatron:items.charged", 1f, 1f,
                PlayerEffectsContract.SoundCategory.MASTER)), f.effects)
            f.effectCompletion.complete(PlayerEffectsContract.Result.APPLIED)
            f.scheduler.advance(2)
            assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
        }
    }

    @Test fun `verified Player refuses the old player effects provider`() {
        Fixture().use { f ->
            val contracts = f.bindings.available().filterNot { it.id == PlayerEffectsContract.CAPABILITY.id() }.toSet() +
                ContractVersion(PlayerEffectsContract.CAPABILITY.id(), "4.0.0")
            assertThrows(AdmissionException::class.java) { ExtensionLoader.load(f.artifacts, contracts) }
        }
    }

    @Test fun `formatted actionbar and categorized sound submit explicit effects through verified entries`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:player.formatted-actionbar", "formatted", player, JsonObject(),
                mapOf("theatron:player.text" to EntryValue.StringValue("<gold>Charged</gold>")), outcomes::add)
            f.host.execute("theatron:player.sound", "sound", player,
                JsonParser.parseString("""{"category":"music"}""").asJsonObject,
                mapOf("theatron:player.soundkey" to EntryValue.StringValue("theatron:items.charged"),
                    "theatron:player.volume" to EntryValue.DecimalValue("0.75"),
                    "theatron:player.pitch" to EntryValue.DecimalValue("0.5")), outcomes::add)
            assertEquals(listOf(
                PlayerEffectsContract.FormattedActionBar(player, "<gold>Charged</gold>"),
                PlayerEffectsContract.Sound(player, "theatron:items.charged", .75f, .5f,
                    PlayerEffectsContract.SoundCategory.MUSIC)), f.effects)
            assertTrue(outcomes.isEmpty(), "Both effects must await module acknowledgement")
            f.effectCompletion.complete(PlayerEffectsContract.Result.APPLIED)
            f.scheduler.advance(2)
            assertEquals(listOf("out", "out"), outcomes.map { (it as ExecutionOutcome.Completed).output })
        }
    }

    @Test fun `command error paths recover rejection and provider exceptions without changing default failure`() {
        for (exceptional in listOf(false, true)) for (routeError in listOf(false, true)) Fixture().use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            val config = JsonParser.parseString("""{"sender":"console","failure":"${if (routeError) "error" else "stop"}"}""").asJsonObject
            f.host.execute("theatron:player.command", "command", UUID.randomUUID(), config,
                mapOf("theatron:player.command_text" to EntryValue.StringValue("missing command")), outcomes::add)
            if (exceptional) f.effectCompletion.completeExceptionally(IllegalStateException("Command failed"))
            else f.effectCompletion.complete(PlayerEffectsContract.Result.REJECTED)
            f.scheduler.advance(2)
            if (routeError) assertEquals("error", (outcomes.single() as ExecutionOutcome.Completed).output)
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        }
    }

    @Test fun `gameplay entries submit typed operations and continue only after acknowledgement`() {
        val player = UUID.randomUUID()
        data class Case(val id: String, val inputs: Map<String, EntryValue>, val expected: PlayerEffectsContract.Request, val config: String = "{}")
        fun text(value: String) = EntryValue.StringValue(value)
        fun decimal(value: String) = EntryValue.DecimalValue(value)
        val point = com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:world-point", "point:home")
        val cases = listOf(
            Case("actionbar", mapOf("text" to text("Hello")), PlayerEffectsContract.ActionBar(player, "Hello")),
            Case("title", mapOf("title" to text("Chapter"), "subtitle" to text("Begins")), PlayerEffectsContract.Title(player, "Chapter", "Begins")),
            Case("damage", mapOf("amount" to decimal("2.5")), PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.DAMAGE, 2.5)),
            Case("heal", mapOf("amount" to decimal("3")), PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.HEAL, 3.0)),
            Case("heal-binary64", mapOf("amount_binary64" to EntryValue.StructuredValue(
                com.apeyron.theatron.api.value.Binary64Value.TYPE_ID,
                com.apeyron.theatron.api.value.Binary64Value(0.123456789123).toJson())),
                PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.HEAL, 0.123456789123)),
            Case("velocity", mapOf("x" to decimal("-1"), "y" to decimal("0.4"), "z" to decimal("2")), PlayerEffectsContract.Velocity(player, -1.0, .4, 2.0)),
            Case("projectile", mapOf("projectile" to text("minecraft:snowball")), PlayerEffectsContract.Projectile(player, PlayerEffectsContract.ProjectileKind.SNOWBALL)),
            Case("take-item", mapOf("itemkey" to text("custom:token"), "amount" to EntryValue.IntegerValue(3)), PlayerEffectsContract.TakeItem(player, "custom:token", 3)),
            Case("checkpoint", emptyMap(), PlayerEffectsContract.Checkpoint(player, point), """{"point":{"kind":"theatron:world-point","key":"point:home"}}"""))
        for (case in cases) for (accepted in listOf(true, false)) Fixture().use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:player.${case.id}", "gameplay", player, JsonParser.parseString(case.config).asJsonObject,
                case.inputs.mapKeys { "theatron:player.${it.key}" }, outcomes::add)
            assertEquals(listOf(case.expected), f.effects); assertTrue(outcomes.isEmpty())
            f.effectCompletion.complete(if (accepted) PlayerEffectsContract.Result.APPLIED else PlayerEffectsContract.Result.REJECTED)
            f.scheduler.advance(2)
            if (accepted) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        }
    }

    @Test fun `verified binary64 value graph feeds exact healing before its continuation`() {
        Fixture(withLogic = true).use { f ->
            val graph = JsonParser.parseString("""
                {"protocol":1,"scope":"player","executionOrder":["arrival","heal","message"],"nodes":[
                  {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"heal","input":"in"}],"inputs":[]},
                  {"id":"amount","entryId":"theatron:logic.binary64","configuration":{"value":"0.123456789123"},"execution":[],"inputs":[]},
                  {"id":"heal","entryId":"theatron:player.heal-binary64","configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:player.amount_binary64","node":"amount","output":"result"}]},
                  {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Healed"},"execution":[],"inputs":[]}
                ]}
                """).asJsonObject
            graph.getAsJsonArray("nodes").forEach { raw -> raw.asJsonObject.apply {
                addProperty("revision", 1)
                addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue(get("entryId").asString)))
            } }
            val program = f.host.prepareGraph("precise-heal", graph)
            program.stage(); program.activate()
            val player = UUID.randomUUID()
            f.listeners.single().accept(player, "Actor"); f.scheduler.advance(5)
            assertEquals(listOf(PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.HEAL,
                0.123456789123)), f.effects)
            assertTrue(f.messages.isEmpty())
            f.effectCompletion.complete(PlayerEffectsContract.Result.APPLIED); f.scheduler.advance(5)
            assertEquals(listOf(player to "Healed"), f.messages)
            assertEquals(0, program.occurrenceCount)
        }
    }

    @Test fun `exact heal rejects invalid numbers and retirement suppresses late continuation`() {
        for (raw in listOf("0.0", "-0.0", "-1.0", "100000.00000000001", "NaN", "Infinity", "01.0")) Fixture().use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            val value = EntryValue.StructuredValue(Binary64Value.TYPE_ID, JsonObject().apply { addProperty("value", raw) })
            f.host.execute("theatron:player.heal-binary64", "invalid-heal", UUID.randomUUID(), JsonObject(),
                mapOf("theatron:player.amount_binary64" to value), outcomes::add)
            f.scheduler.advance(5)
            assertTrue(f.effects.isEmpty(), raw)
            assertTrue(outcomes.single() is ExecutionOutcome.Failed, raw)
        }
        for (retirement in listOf("none", "player", "provider", "generation", "handle"))
            for (amount in listOf(0.01, 0.123456789123, 2048.0, 100000.0)) Fixture().use { f ->
                val player = UUID.randomUUID()
                val outcomes = mutableListOf<ExecutionOutcome>()
                val value = EntryValue.StructuredValue(Binary64Value.TYPE_ID,
                    com.apeyron.theatron.api.value.Binary64Value(amount).toJson())
                val handle = f.host.execute("theatron:player.heal-binary64", "precise-heal", player, JsonObject(),
                    mapOf("theatron:player.amount_binary64" to value), outcomes::add)
                assertEquals(listOf(PlayerEffectsContract.Health(player, PlayerEffectsContract.HealthOperation.HEAL, amount)), f.effects)
                assertTrue(outcomes.isEmpty())
                when (retirement) {
                    "player" -> f.host.retirePlayer(player)
                    "provider" -> f.bindings.revoke(PlayerEffectsContract.CAPABILITY.id())
                    "generation" -> f.host.close()
                    "handle" -> handle.close()
                }
                f.effectCompletion.complete(PlayerEffectsContract.Result.APPLIED); f.scheduler.advance(5)
                if (retirement == "none") assertEquals(ExecutionOutcome.Completed("out"), outcomes.single())
                else assertTrue(outcomes.isEmpty(), retirement)
                assertEquals(0, f.host.ownedResources); assertEquals(0, f.host.pendingJobs)
            }
    }

    @Test fun `literal and event-fed messages execute the independently verified first-party package`() {
        for (provider in listOf(false, true)) Fixture().use { fixture ->
            val graph = fixture.plan(provider)
            val before = CanonicalJson.encode(graph)
            val program = fixture.host.prepareGraph("players", graph)
            assertTrue(fixture.listeners.isEmpty())
            program.stage(); program.activate()
            val alice = UUID.randomUUID(); val bob = UUID.randomUUID()
            val listener = fixture.listeners.single()
            listener.accept(alice, "Alice"); listener.accept(bob, "Bob")
            fixture.scheduler.advance(10)
            assertEquals(listOf(alice to if (provider) "Alice" else "<red>Literal welcome</red>", bob to if (provider) "Bob" else "<red>Literal welcome</red>"), fixture.messages)
            assertEquals(before, CanonicalJson.encode(graph))
            assertTrue(fixture.diagnostics.isEmpty())
            assertEquals(0, program.occurrenceCount); assertEquals(0, fixture.host.instanceCount)
            program.close(); assertTrue(fixture.listeners.isEmpty())
            listener.accept(alice, "Late"); fixture.scheduler.advance(5)
            assertEquals(2, fixture.messages.size)
            assertEquals(0, fixture.scheduler.pending)
        }
    }

    @Test fun `commands accept composed text from a graph value input`() {
        Fixture().use { f ->
            val graph = f.plan(true)
            val command = graph.getAsJsonArray("nodes").first { it.asJsonObject["entryId"].asString == "theatron:player.message" }.asJsonObject
            command.addProperty("entryId", "theatron:player.command")
            command.addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue("theatron:player.command")))
            command.add("configuration", JsonParser.parseString("""{"sender":"console"}"""))
            command.getAsJsonArray("inputs").first().asJsonObject.addProperty("context", "theatron:player.command_text")
            val program = f.host.prepareGraph("composed-command", graph); program.stage(); program.activate()
            val player = UUID.randomUUID(); f.listeners.single().accept(player, "Alice"); f.scheduler.advance(5)
            val request = f.effects.single() as com.apeyron.theatron.api.player.PlayerEffectsContract.Command
            assertEquals("Alice", request.command()); assertEquals(player, request.playerId()); assertTrue(request.asConsole())
            f.effectCompletion.complete(com.apeyron.theatron.api.player.PlayerEffectsContract.Result.APPLIED)
            f.scheduler.advance(5); assertEquals(0, program.occurrenceCount)
        }
    }
    @Test fun `missing or competing message sources cannot activate a player story`() {
        Fixture().use { fixture ->
            for (provider in listOf(false, true)) {
                val graph = fixture.plan(provider)
                val config = graph.getAsJsonArray("nodes")[1].asJsonObject.getAsJsonObject("configuration")
                if (provider) config.addProperty("message", "Conflicting source") else config.remove("message")
                assertThrows(IllegalArgumentException::class.java) { fixture.host.prepareGraph("invalid", graph) }
                assertTrue(fixture.listeners.isEmpty()); assertTrue(fixture.messages.isEmpty())
            }
        }
    }
    @Test fun `module loss removes the first-party join subscription and fences late events`() {
        Fixture().use { fixture ->
            val program = fixture.host.prepareGraph("revoked", fixture.plan(false)); program.stage(); program.activate()
            val listener = fixture.listeners.single()
            fixture.bindings.revoke("theatron:flow")
            listener.accept(UUID.randomUUID(), "Late"); fixture.scheduler.advance(5)
            assertFalse(fixture.host.active); assertTrue(program.closed)
            assertTrue(fixture.listeners.isEmpty()); assertTrue(fixture.messages.isEmpty())
            assertEquals(0, fixture.host.pendingJobs); assertEquals(0, fixture.scheduler.pending)
        }
    }
}
