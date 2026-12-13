package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemChargeContract
import com.apeyron.theatron.api.content.ItemExperienceContract
import com.apeyron.theatron.api.content.ItemCooldownContract
import com.apeyron.theatron.api.content.ItemCooldownKey
import com.apeyron.theatron.api.content.ItemProjectileContract
import com.apeyron.theatron.api.content.ItemInventoryContract
import com.apeyron.theatron.api.value.Binary64Value

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.CustomBlockEventsContract
import com.apeyron.theatron.api.content.CustomBlockReference
import com.apeyron.theatron.api.content.FurnitureEventsContract
import com.apeyron.theatron.api.content.FurnitureReference
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.content.ItemInteractionContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonParser
import java.nio.file.Files
import java.nio.file.Path
import java.util.Optional
import java.util.Locale
import java.util.UUID
import java.util.function.Consumer
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class FirstPartyItemTest {
    @Test fun `Item inventory actions preserve selection operation amount and managed completion`() {
        for (custom in listOf(false, true)) for (operation in ItemInventoryContract.Operation.values())
            for (retirement in listOf("none", "player", "provider", "generation", "handle"))
                for (result in ItemInventoryContract.Result.values()) Fixture().use { f ->
                    val player = UUID.randomUUID()
                    val kind = if (custom) "custom" else "vanilla"
                    val id = if (operation == ItemInventoryContract.Operation.GIVE) "give-$kind" else "take-$kind-available"
                    val config = if (custom) f.config.deepCopy().apply { remove("hand") }
                        else com.google.gson.JsonObject().apply { addProperty("material", "minecraft:paper") }
                    config.addProperty("amount", 64)
                    val inputs = mutableMapOf<String, EntryValue>("theatron:item.inventory_amount" to EntryValue.IntegerValue(64))
                    if (!custom) inputs["theatron:item.inventory_material"] = EntryValue.StringValue("minecraft:paper")
                    val selection = if (custom) ItemInventoryContract.Custom(f.ref) else ItemInventoryContract.Vanilla("minecraft:paper")
                    val outcomes = mutableListOf<ExecutionOutcome>()
                    val handle = f.host.execute("theatron:item.$id", "inventory", player, config, inputs, outcomes::add)
                    assertEquals(listOf(ItemInventoryContract.Request(player, selection, 64, operation)), f.inventoryRequests)
                    assertTrue(outcomes.isEmpty())
                    when (retirement) {
                        "player" -> f.host.retirePlayer(player)
                        "provider" -> f.bindings.revoke(ItemInventoryContract.CAPABILITY.id())
                        "generation" -> f.host.close()
                        "handle" -> handle.close()
                    }
                    f.inventoryCompletion.complete(result); f.scheduler.advance(5)
                    if (retirement != "none") assertTrue(outcomes.isEmpty(), retirement)
                    else if (result == ItemInventoryContract.Result.APPLIED)
                        assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
                    else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
                    assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
                    assertEquals(0, f.host.pendingJobs); assertEquals(0, f.scheduler.pending)
                }
    }

    @Test fun `Item projectile preserves explicit attribution and exact velocity through managed completion`() {
        for (retirement in listOf("none", "player", "provider", "generation", "handle"))
            for (result in ItemProjectileContract.Result.values()) Fixture().use { f ->
                val player = UUID.randomUUID()
                val config = f.config.deepCopy().apply { remove("hand"); addProperty("projectile", "minecraft:wind_charge") }
                val velocity = Math.nextUp(0.05)
                val outcomes = mutableListOf<ExecutionOutcome>()
                val handle = f.host.execute("theatron:item.launch-projectile", "launch", player, config,
                    mapOf("theatron:item.projectile" to EntryValue.StringValue("minecraft:wind_charge"),
                        "theatron:item.velocity" to EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(velocity).toJson())), outcomes::add)
                assertEquals(listOf(ItemProjectileContract.Request(player, f.ref, "minecraft:wind_charge", velocity)), f.projectileRequests)
                assertTrue(outcomes.isEmpty())
                when (retirement) {
                    "player" -> f.host.retirePlayer(player)
                    "provider" -> f.bindings.revoke(ItemProjectileContract.CAPABILITY.id())
                    "generation" -> f.host.close()
                    "handle" -> handle.close()
                }
                f.projectileCompletion.complete(result); f.scheduler.advance(5)
                if (retirement != "none") assertTrue(outcomes.isEmpty(), retirement)
                else if (result == ItemProjectileContract.Result.DISPATCHED)
                    assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
                else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
                assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
                assertEquals(0, f.host.pendingJobs); assertEquals(0, f.scheduler.pending)
            }
    }

    @Test fun `Engine Item publication manifests match the verified first party artifacts`() {
        for (name in listOf("item", "player", "story", "logic")) {
            val verified = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
                JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
                HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
            val fixture = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"),
                "item-sprint", "$name-manifest.json"))).asJsonObject
            assertEquals(JsonParser.parseString("""["paper-1.21.4"]"""), fixture.getAsJsonArray("targets"), name)
            fixture.add("targets", com.google.gson.JsonArray().apply { add(System.getProperty("theatron.target")) })
            assertEquals(fixture, verified.manifest(), name)
        }
    }

    @Test fun `managed Item use submits the exact source once and completes only after admission`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            val source = UUID.randomUUID()
            val outcomes = mutableListOf<ExecutionOutcome>()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bindingId", "use") }
            val details = EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"$source","button":"right"}"""))
            f.host.execute("theatron:item.use", "use", player, config, mapOf("theatron:item.details" to details), outcomes::add)
            assertEquals(listOf(ItemInteractionContract.Request(player, f.ref, "use", source)), f.admissions)
            assertTrue(outcomes.isEmpty())
            f.admissionCompletion.complete(ItemInteractionContract.Result.ADMITTED)
            f.scheduler.advance(3)
            assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
            assertEquals(0, f.host.instanceCount)
            assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `managed Item use refuses missing sources and reports admission failure without continuation`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bindingId", "use") }
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:item.use", "missing", player, config,
                mapOf("theatron:item.details" to EntryValue.StructuredValue("theatron:item-observation", com.google.gson.JsonObject())), outcomes::add)
            f.scheduler.advance(3)
            assertEquals("item.source-missing", (outcomes.single() as ExecutionOutcome.Failed).code)
            assertTrue(f.admissions.isEmpty())
            outcomes.clear()
            val details = EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}"""))
            f.host.execute("theatron:item.use", "denied", player, config, mapOf("theatron:item.details" to details), outcomes::add)
            f.admissionCompletion.complete(ItemInteractionContract.Result.PERMISSION)
            f.scheduler.advance(3)
            assertEquals("item.use-permission", (outcomes.single() as ExecutionOutcome.Failed).code)
            assertEquals(1, f.admissions.size)
            assertEquals(0, f.host.instanceCount)
        }
    }

    @Test fun `each Item root passes its physical source through admission before graph effects`() {
        for (kind in ItemEventsContract.Kind.values()) Fixture(withPlayer = true).use { f ->
            val eventId = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            val graph = JsonParser.parseString("""
                {"protocol":1,"scope":"player","executionOrder":["event","use","message"],"nodes":[
                  {"id":"event","entryId":"theatron:item.$eventId","configuration":{"item":{"kind":"theatron:item","key":"item:first"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
                  {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"item:first"},"bindingId":"use"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"event","output":"details"}]},
                  {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Admitted"},"execution":[],"inputs":[]}
                ]}
                """).asJsonObject
            val entries = f.artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
                .associate { it.asJsonObject["id"].asString to it.asJsonObject }
            graph.getAsJsonArray("nodes").forEach { raw -> raw.asJsonObject.apply {
                addProperty("revision", 1)
                addProperty("entrySha256", CanonicalJson.digest(entries.getValue(get("entryId").asString)))
            } }
            val program = f.host.prepareGraph("physical-$eventId", graph)
            program.stage(); program.activate()
            val player = UUID.randomUUID(); val source = UUID.randomUUID()
            val occurrence = ItemEventsContract.Occurrence(kind, player, f.held.get(), Optional.of(ItemEventsContract.Slot.MAIN_HAND),
                if (kind == ItemEventsContract.Kind.INTERACT) Optional.of(ItemEventsContract.Button.RIGHT) else Optional.empty(),
                Optional.empty(), WorldLocation(player, 1.0, 64.0, 2.0, 0f, 0f), Optional.of(source),
                if (kind == ItemEventsContract.Kind.HIT) java.util.OptionalDouble.of(1.0) else java.util.OptionalDouble.empty())
            f.subscriptions.single().callback.accept(occurrence); f.scheduler.advance(5)
            assertEquals(listOf(ItemInteractionContract.Request(player, f.ref, "use", source)), f.admissions, eventId)
            assertTrue(f.messages.isEmpty())
            f.admissionCompletion.complete(ItemInteractionContract.Result.ADMITTED); f.scheduler.advance(5)
            assertEquals(listOf(player to "Admitted"), f.messages, eventId)
            assertEquals(0, program.occurrenceCount)
        }
    }

    @Test fun `managed Item use retires on player provider generation or explicit handle loss`() {
        for (retirement in listOf("player", "provider", "generation", "handle")) Fixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bindingId", "use") }
            val details = EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}"""))
            val outcomes = mutableListOf<ExecutionOutcome>()
            val handle = f.host.execute("theatron:item.use", "managed", player, config, mapOf("theatron:item.details" to details), outcomes::add)
            assertEquals(1, f.host.instanceCount)
            when (retirement) {
                "player" -> f.host.retirePlayer(player)
                "provider" -> f.bindings.revoke(ItemInteractionContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle.close()
            }
            f.admissionCompletion.complete(ItemInteractionContract.Result.ADMITTED)
            f.scheduler.advance(5)
            assertTrue(outcomes.isEmpty(), retirement)
            assertEquals(1, f.admissions.size, retirement)
            assertEquals(0, f.host.instanceCount, retirement)
            assertEquals(0, f.host.ownedResources, retirement)
            assertEquals(0, f.host.pendingJobs, retirement)
            assertEquals(0, f.scheduler.pending, retirement)
        }
    }

    @Test fun `independent Extension uses the same Item contracts without Content changes`() {
        Fixture(withProbe = true).use { f ->
            val player = UUID.randomUUID()
            assertTrue(f.host.condition("example:item.has-stack", player, com.google.gson.JsonObject(), emptyMap()))
            f.held = Optional.empty()
            assertFalse(f.host.condition("example:item.has-stack", player, com.google.gson.JsonObject(), emptyMap()))
            val received = mutableListOf<EventOccurrence>()
            f.host.subscribe("example:item.hit", "probe", f.config.deepCopy().apply { remove("hand") }, received::add)
            val subscription = f.subscriptions.single()
            assertEquals(ItemEventsContract.Kind.HIT, subscription.kind)
            assertEquals(f.ref, subscription.ref)
            subscription.callback.accept(ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, player,
                ItemReadContract.Snapshot(f.ref, "minecraft:paper", 4, "deployment-1"), Optional.empty(), Optional.empty(), Optional.empty(),
                WorldLocation(player, 1.0, 64.0, 2.0, 0f, 0f), Optional.empty(), java.util.OptionalDouble.of(2.5)))
            f.scheduler.advance(2)
            assertEquals(EntryValue.IntegerValue(4), received.single().values["example:item.count"])
            f.host.close()
            assertTrue(f.subscriptions.isEmpty())
        }
    }

    @Test fun `each verified Item event runs shared message and sound actions and revocation cancels queued work`() {
        for (kind in ItemEventsContract.Kind.values()) for (formatted in listOf(false, true)) Fixture(withPlayer = true).use { f ->
            val eventId = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            val messageEntry = if (formatted) "formatted-message" else "message"
            val messageConfiguration = if (formatted) """{"message":"<gold>Charged</gold>"}""" else "{}"
            val messageInputs = if (formatted) "[]" else """[{"context":"theatron:player.message_text","node":"item","output":"material"}]"""
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["item","message","sound"],"nodes":[
                {"id":"item","entryId":"theatron:item.$eventId","configuration":{"item":{"kind":"theatron:item","key":"item:first"}},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                {"id":"message","entryId":"theatron:player.$messageEntry","configuration":$messageConfiguration,"execution":[{"output":"out","node":"sound","input":"in"}],"inputs":$messageInputs},
                {"id":"sound","entryId":"theatron:player.sound","configuration":{"soundKey":"minecraft:entity.player.levelup","volume":"0.5","pitch":"1.5"},"execution":[],"inputs":[]}
            ]}""").asJsonObject
            val entries = f.artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
                .associate { it.asJsonObject["id"].asString to it.asJsonObject }
            for (raw in graph.getAsJsonArray("nodes")) raw.asJsonObject.apply {
                addProperty("revision", 1)
                addProperty("entrySha256", CanonicalJson.digest(entries.getValue(get("entryId").asString)))
            }
            val program = f.host.prepareGraph("item-response", graph)
            program.stage(); program.activate()
            val subscriber = f.subscriptions.single()
            val player = UUID.randomUUID()
            val occurrence = ItemEventsContract.Occurrence(kind, player, f.held.get(),
                Optional.of(ItemEventsContract.Slot.MAIN_HAND),
                if (kind == ItemEventsContract.Kind.INTERACT) Optional.of(ItemEventsContract.Button.RIGHT) else Optional.empty(), Optional.empty(),
                WorldLocation(player, 1.0, 64.0, 2.0, 0f, 0f), Optional.empty(),
                if (kind == ItemEventsContract.Kind.HIT) java.util.OptionalDouble.of(3.0) else java.util.OptionalDouble.empty())
            subscriber.callback.accept(occurrence); f.scheduler.advance(10)
            val expectedMessages = if (formatted) emptyList() else listOf(player to "minecraft:paper")
            val expectedEffects = listOfNotNull(
                if (formatted) PlayerEffectsContract.FormattedMessage(player, "<gold>Charged</gold>") else null,
                PlayerEffectsContract.Sound(player, "minecraft:entity.player.levelup", .5f, 1.5f))
            assertEquals(expectedMessages, f.messages)
            assertEquals(expectedEffects, f.effects)
            assertEquals(List(expectedEffects.size) { "effect.submitted" }, f.diagnostics.map { it.code })
            subscriber.callback.accept(occurrence)
            f.bindings.revoke(ItemEventsContract.CAPABILITY.id())
            f.scheduler.advance(10)
            assertTrue(program.closed); assertFalse(f.host.active); assertTrue(f.subscriptions.isEmpty())
            assertEquals(expectedMessages, f.messages)
            assertEquals(expectedEffects, f.effects)
            subscriber.callback.accept(occurrence); f.scheduler.advance(10)
            assertEquals(expectedMessages, f.messages)
            assertEquals(expectedEffects, f.effects)
            assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `only the verified hit event carries the exact damage the hit dealt`() {
        Fixture().use { f ->
            val declaring = f.artifacts.first().manifest().getAsJsonArray("entries").map { it.asJsonObject }
                .filter { entry -> entry.getAsJsonArray("ports").any { it.asJsonObject["id"].asString == "damage" } }
                .map { it["id"].asString }
            assertEquals(listOf("theatron:item.hit"), declaring)
            val player = UUID.randomUUID()
            val received = mutableListOf<EventOccurrence>()
            f.host.subscribe("theatron:item.hit", "damage", f.config.deepCopy().apply { remove("hand") }, received::add)
            val dealt = Math.nextUp(0.5)
            f.subscriptions.single().callback.accept(ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, player,
                f.held.get(), Optional.of(ItemEventsContract.Slot.MAIN_HAND), Optional.empty(), Optional.empty(),
                WorldLocation(player, 1.0, 64.0, 2.0, 0f, 0f), Optional.empty(), java.util.OptionalDouble.of(dealt)))
            f.scheduler.advance(2)
            assertEquals(EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(dealt).toJson()),
                received.single().values["theatron:item.damage"])
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `missing or wrong version Item contracts cannot load the verified package`() {
        Fixture().use { f ->
            for ((id, wrongVersion) in listOf(ItemReadContract.CAPABILITY.id() to "1.0.0",
                ItemEventsContract.CAPABILITY.id() to "1.0.0", ItemEventsContract.CAPABILITY.id() to "1.1.0",
                ItemEventsContract.CAPABILITY.id() to "2.0.0",
                ItemEventsContract.CAPABILITY.id() to "4.0.0", ItemInteractionContract.CAPABILITY.id() to "2.0.0",
                ItemEventsContract.CAPABILITY.id() to "4.1.0",
                ItemEventsContract.CAPABILITY.id() to "3.0.0", ItemInteractionContract.CAPABILITY.id() to "1.0.0",
                ItemCooldownContract.CAPABILITY.id() to "2.0.0", ItemProjectileContract.CAPABILITY.id() to "2.0.0",
                ItemInventoryContract.CAPABILITY.id() to "2.0.0", CustomBlockEventsContract.CAPABILITY.id() to "0.9.0",
                CustomBlockEventsContract.CAPABILITY.id() to "1.0.0", CustomBlockEventsContract.CAPABILITY.id() to "2.0.0",
                FurnitureEventsContract.CAPABILITY.id() to "0.9.0", FurnitureEventsContract.CAPABILITY.id() to "1.1.0",
                FurnitureEventsContract.CAPABILITY.id() to "1.2.0", FurnitureEventsContract.CAPABILITY.id() to "2.0.0")) {
                val contracts = f.bindings.available().filterNot { it.id == id }.toSet()
                assertThrows(Exception::class.java) { ExtensionLoader.load(f.artifacts, contracts) }
                assertThrows(Exception::class.java) { ExtensionLoader.load(f.artifacts, contracts + ContractVersion(id, wrongVersion)) }
            }
        }
    }

    @Test fun `a newer minor of an Item contract still loads the verified package`() {
        // ADR-0114, amended: a minor only adds, so the package built against the older one runs.
        Fixture().use { f ->
            for ((id, newerMinor) in listOf(CustomBlockEventsContract.CAPABILITY.id() to "1.2.0",
                FurnitureEventsContract.CAPABILITY.id() to "1.4.0", ItemEventsContract.CAPABILITY.id() to "4.6.0")) {
                val contracts = f.bindings.available().filterNot { it.id == id }.toSet() + ContractVersion(id, newerMinor)
                assertTrue(ExtensionLoader.load(f.artifacts, contracts).isNotEmpty())
            }
        }
    }

    @Test fun `duplicate subscription cannot replace its owner and stale handle cannot remove replacement`() {
        Fixture().use { f ->
            val config = f.config.deepCopy().apply { remove("hand") }
            val first = f.host.subscribe("theatron:item.hit", "owner", config) {}
            assertThrows(IllegalArgumentException::class.java) { f.host.subscribe("theatron:item.hit", "owner", config) {} }
            assertEquals(1, f.subscriptions.size)
            first.close()
            val replacement = f.host.subscribe("theatron:item.hit", "owner", config) {}
            first.close()
            assertEquals(1, f.subscriptions.size)
            replacement.close()
            assertTrue(f.subscriptions.isEmpty())
        }
    }

    @Test fun `read provider revocation retires reads and typed Item configuration rejects other resource kinds`() {
        Fixture().use { f ->
            val invalid = f.config.deepCopy().apply { getAsJsonObject("item").addProperty("kind", "theatron:quest") }
            assertThrows(Exception::class.java) { f.host.condition("theatron:item.is-held", UUID.randomUUID(), invalid, emptyMap()) }
            assertTrue(f.reads.isEmpty())
            f.bindings.revoke(ItemReadContract.CAPABILITY.id())
            assertFalse(f.host.active)
            assertThrows(IllegalStateException::class.java) { f.host.condition("theatron:item.is-held", UUID.randomUUID(), f.config, emptyMap()) }
            assertTrue(f.reads.isEmpty())
        }
    }

    @Test fun `interaction subscriptions select button hand and target before emitting`() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val config = f.config.deepCopy().apply {
                addProperty("hand", "off"); addProperty("button", "left"); addProperty("target", "entity")
            }
            f.host.subscribe("theatron:item.interact", "filtered", config, received::add)
            val player = UUID.randomUUID()
            val location = WorldLocation(player, 0.0, 64.0, 0.0, 0f, 0f)
            for (hand in listOf(ItemEventsContract.Slot.MAIN_HAND, ItemEventsContract.Slot.OFF_HAND)) {
                for (button in ItemEventsContract.Button.values()) {
                    for (target in listOf(ItemEventsContract.Air(location), ItemEventsContract.Entity(player, location, true))) {
                        f.subscriptions.single().callback.accept(ItemEventsContract.Occurrence(ItemEventsContract.Kind.INTERACT,
                            player, f.held.get(), Optional.of(hand), Optional.of(button), Optional.of(target), location))
                        f.scheduler.advance(2)
                    }
                }
            }
            assertEquals(1, received.size)
            val details = received.single().values.getValue("theatron:item.details") as EntryValue.StructuredValue
            assertEquals("off-hand", details.value.asJsonObject["slot"].asString)
            assertEquals("left", details.value.asJsonObject["button"].asString)
            assertEquals(player.toString(), details.value.asJsonObject["entityId"].asString)
        }
    }

    @Test fun `event details preserve optional slot button and each detached target without inventing context`() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            f.host.subscribe("theatron:item.interact", "details", f.config.deepCopy().apply { addProperty("hand", "any") }, received::add)
            val world = UUID.fromString("12345678-1234-1234-1234-123456789abc")
            val entity = UUID.fromString("abcdefab-1234-1234-1234-123456789abc")
            val location = WorldLocation(world, 1.5, 64.0, -2.5, 90f, 0f)
            val position = BlockPosition(world, 1, 63, -3)
            val targets = listOf(Optional.empty<ItemEventsContract.Target>(), Optional.of(ItemEventsContract.Air(location)),
                Optional.of(ItemEventsContract.Block(position, "minecraft:stone")), Optional.of(ItemEventsContract.Entity(entity, location, true)))
            val expected = listOf("""{"button":"right"}""",
                """{"button":"right","slot":"main-hand","air":{"worldId":"$world","x":"1.5","y":"64.0","z":"-2.5","yaw":"90.0","pitch":"0.0"}}""",
                """{"button":"right","slot":"main-hand","blockPosition":{"worldId":"$world","x":1,"y":63,"z":-3},"blockMaterial":"minecraft:stone"}""",
                """{"button":"right","slot":"main-hand","entityId":"$entity","entityLocation":{"worldId":"$world","x":"1.5","y":"64.0","z":"-2.5","yaw":"90.0","pitch":"0.0"}}""")
            for ((index, target) in targets.withIndex()) {
                f.subscriptions.single().callback.accept(ItemEventsContract.Occurrence(ItemEventsContract.Kind.INTERACT,
                    UUID.randomUUID(), f.held.get(), if (index == 0) Optional.empty() else Optional.of(ItemEventsContract.Slot.MAIN_HAND),
                    Optional.of(ItemEventsContract.Button.RIGHT), target.map { it }, location))
                f.scheduler.advance(2)
                val details = received.last().values["theatron:item.details"] as? EntryValue.StructuredValue
                assertNotNull(details)
                assertEquals("theatron:item-observation", details!!.typeId)
                assertEquals(JsonParser.parseString(expected[index]), details.value)
            }
        }
    }

    @Test fun `each Item event exposes typed identity and closes its module subscription`() {
        for (kind in ItemEventsContract.Kind.values()) for (living in listOf(null, false, true)) Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val config = f.config.deepCopy().apply {
                if (kind == ItemEventsContract.Kind.INTERACT) addProperty("hand", "any") else remove("hand")
            }
            val id = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            val handle = f.host.subscribe("theatron:item.$id", "item", config, received::add)
            val subscription = f.subscriptions.single()
            assertEquals(kind, subscription.kind)
            assertEquals(f.ref, subscription.ref)
            val player = UUID.randomUUID()
            val target = UUID.randomUUID()
            val occurrence = ItemEventsContract.Occurrence(kind, player, f.held.get(), Optional.empty(),
                if (kind == ItemEventsContract.Kind.INTERACT) Optional.of(ItemEventsContract.Button.RIGHT) else Optional.empty(),
                if (living == null) Optional.empty() else Optional.of(ItemEventsContract.Entity(target,
                    WorldLocation(UUID.randomUUID(), 0.0, 64.0, 0.0, 0f, 0f), living)),
                WorldLocation(player, 1.25, 65.5, -2.125, 90f, -45f), Optional.empty(),
                if (kind == ItemEventsContract.Kind.HIT) java.util.OptionalDouble.of(1.0) else java.util.OptionalDouble.empty())
            subscription.callback.accept(occurrence)
            f.scheduler.advance(2)
            assertEquals(player, received.single().playerId)
            assertEquals(EntryValue.StructuredValue(WorldLocation.TYPE_ID,
                WorldLocation(player, 1.25, 65.5, -2.125, 90f, -45f).toJson()),
                received.single().values["theatron:item.action_location"])
            assertEquals(EntryValue.ReferenceValue("theatron:item", "item:first"), received.single().values["theatron:item.item"])
            assertEquals(EntryValue.IntegerValue(3), received.single().values["theatron:item.amount"])
            assertEquals(EntryValue.StringValue("minecraft:paper"), received.single().values["theatron:item.material"])
            assertEquals(EntryValue.StringValue("deployment-1"), received.single().values["theatron:item.deployment"])
            assertEquals(EntryValue.StringValue((if (living == true) target else player).toString()),
                received.single().values["theatron:item.action_target"])
            handle.close()
            assertTrue(f.subscriptions.isEmpty())
            subscription.callback.accept(occurrence)
            f.scheduler.advance(2)
            assertEquals(1, received.size)
        }
    }

    @Test fun `verified Item package reads the selected hand and refuses another Item identity`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            assertTrue(f.host.condition("theatron:item.is-held", player, f.config, emptyMap()))
            assertEquals(listOf(player to ItemReadContract.Hand.MAIN), f.reads)
            f.held = Optional.empty()
            assertFalse(f.host.condition("theatron:item.is-held", player, f.config, emptyMap()))
            f.held = Optional.of(ItemReadContract.Snapshot(RuntimeResourceReference("theatron:item", "item:other"),
                "minecraft:paper", 1, "deployment-1"))
            assertFalse(f.host.condition("theatron:item.is-held", player, f.config, emptyMap()))
            val offhand = f.config.deepCopy().apply { addProperty("hand", "off") }
            f.host.condition("theatron:item.is-held", player, offhand, emptyMap())
            assertEquals(player to ItemReadContract.Hand.OFF, f.reads.last())
        }
    }

    @Test fun `verified named cooldown readiness reads exact key and current result`() {
        for (literal in listOf(false, true)) Fixture().use { f ->
            assertEquals("2.14.1", f.artifacts.first().version)
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply {
                remove("hand")
                if (literal) addProperty("name", "theatron:spell")
            }
            val inputs = mapOf("theatron:item.cooldown_name" to EntryValue.StringValue("theatron:spell"))
            for (ready in listOf(false, true)) {
                f.cooldownRead = { ready }
                assertEquals(ready, f.host.condition("theatron:item.cooldown-ready", player, config, inputs))
            }
            assertEquals(List(2) { ItemCooldownKey(player, f.ref, "theatron:spell") }, f.cooldownReads)
            assertTrue(f.cooldownRequests.isEmpty()); assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `verified named cooldown set waits for applied and refuses other provider results`() {
        for (literal in listOf(false, true)) for (result in ItemCooldownContract.Result.values()) Fixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply {
                remove("hand")
                if (literal) { addProperty("name", "theatron:spell"); addProperty("ticks", 20) }
            }
            val inputs = mapOf("theatron:item.cooldown_name" to EntryValue.StringValue("theatron:spell"),
                "theatron:item.cooldown_ticks" to EntryValue.IntegerValue(20))
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:item.set-cooldown", "cooldown", player, config, inputs, outcomes::add)
            assertEquals(listOf(ItemCooldownContract.Request(ItemCooldownKey(player, f.ref, "theatron:spell"), 20)), f.cooldownRequests)
            f.scheduler.advance(3)
            assertTrue(outcomes.isEmpty(), "Pending module operation must not emit positive output")
            f.cooldownCompletion.complete(result); f.scheduler.advance(3)
            if (result == ItemCooldownContract.Result.APPLIED)
                assertEquals(ExecutionOutcome.Completed("out"), outcomes.single())
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `named cooldown late completion cannot survive player provider generation or handle retirement`() {
        for (retirement in listOf("player", "provider", "generation", "handle")) Fixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply { remove("hand") }
            val outcomes = mutableListOf<ExecutionOutcome>()
            val handle = f.host.execute("theatron:item.set-cooldown", "retired-cooldown", player, config,
                mapOf("theatron:item.cooldown_name" to EntryValue.StringValue("theatron:spell"),
                    "theatron:item.cooldown_ticks" to EntryValue.IntegerValue(20)), outcomes::add)
            assertEquals(listOf(ItemCooldownContract.Request(ItemCooldownKey(player, f.ref, "theatron:spell"), 20)), f.cooldownRequests)
            assertTrue(outcomes.isEmpty())
            when (retirement) {
                "player" -> f.host.retirePlayer(player)
                "provider" -> f.bindings.revoke(ItemCooldownContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle.close()
            }
            f.cooldownCompletion.complete(ItemCooldownContract.Result.APPLIED); f.scheduler.advance(5)
            assertTrue(outcomes.isEmpty(), retirement)
            assertEquals(1, f.cooldownRequests.size)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
            assertEquals(0, f.host.pendingJobs); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `verified charge actions submit the observed source and continue only when applied`() {
        for (restore in listOf(false, true)) for (literal in listOf(false, true)) for (result in ItemChargeContract.Result.values()) Fixture().use { f ->
            val player = UUID.randomUUID()
            val source = UUID.randomUUID()
            val config = f.config.deepCopy().apply { remove("hand"); if (literal) addProperty("amount", 3) }
            val details = EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"$source"}"""))
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute(if (restore) "theatron:item.restore-charges" else "theatron:item.spend-charges", "charges", player, config,
                mapOf("theatron:item.details" to details, "theatron:item.charge_amount" to EntryValue.IntegerValue(3)), outcomes::add)
            assertEquals(listOf(ItemChargeContract.Request(player, f.ref, source, if (restore) 3 else -3)), f.chargeRequests)
            f.scheduler.advance(3)
            assertTrue(outcomes.isEmpty(), "Pending module operation must not emit positive output")
            f.chargeCompletion.complete(result); f.scheduler.advance(3)
            if (result == ItemChargeContract.Result.APPLIED) assertEquals(ExecutionOutcome.Completed("out"), outcomes.single())
            else assertEquals("item.charges-${result.name.lowercase(Locale.ROOT)}", (outcomes.single() as ExecutionOutcome.Failed).code)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `charge actions refuse a missing source or out of range amount before submitting`() {
        for (details in listOf("""{}""", """{"sourceId":"not-a-uuid"}""")) Fixture().use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:item.spend-charges", "charges", UUID.randomUUID(), f.config.deepCopy().apply { remove("hand") },
                mapOf("theatron:item.details" to EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString(details)),
                    "theatron:item.charge_amount" to EntryValue.IntegerValue(1)), outcomes::add)
            f.scheduler.advance(3)
            assertEquals("item.source-missing", (outcomes.single() as ExecutionOutcome.Failed).code)
            assertTrue(f.chargeRequests.isEmpty())
        }
        // The host holds a connected amount to the field's declared bounds before the action runs.
        for (amount in listOf(0L, -1L, 1_000_001L)) Fixture().use { f ->
            assertThrows(IllegalArgumentException::class.java) {
                f.host.execute("theatron:item.spend-charges", "charges", UUID.randomUUID(), f.config.deepCopy().apply { remove("hand") },
                    mapOf("theatron:item.details" to EntryValue.StructuredValue("theatron:item-observation",
                        JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}""")),
                        "theatron:item.charge_amount" to EntryValue.IntegerValue(amount))) {}
            }
            assertTrue(f.chargeRequests.isEmpty()); assertEquals(0, f.host.instanceCount)
        }
    }

    @Test fun `charge late completion cannot survive player provider generation or handle retirement`() {
        for (retirement in listOf("player", "provider", "generation", "handle")) Fixture().use { f ->
            val player = UUID.randomUUID()
            val outcomes = mutableListOf<ExecutionOutcome>()
            val handle = f.host.execute("theatron:item.spend-charges", "retired-charges", player, f.config.deepCopy().apply { remove("hand") },
                mapOf("theatron:item.details" to EntryValue.StructuredValue("theatron:item-observation",
                    JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}""")),
                    "theatron:item.charge_amount" to EntryValue.IntegerValue(1)), outcomes::add)
            assertEquals(1, f.chargeRequests.size)
            when (retirement) {
                "player" -> f.host.retirePlayer(player)
                "provider" -> f.bindings.revoke(ItemChargeContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle.close()
            }
            f.chargeCompletion.complete(ItemChargeContract.Result.APPLIED); f.scheduler.advance(5)
            assertTrue(outcomes.isEmpty(), retirement)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
            assertEquals(0, f.host.pendingJobs); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `verified bottling submits the configured cost once and continues only when applied`() {
        val results = listOf(AbilityOutcome.APPLIED, AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.STALE, AbilityOutcome.DENIED).map { ItemExperienceContract.Bottled(it, "because ${it.code()}") }
        for (durability in listOf(null, 3)) for (result in results) Fixture().use { f ->
            val player = UUID.randomUUID()
            val source = UUID.randomUUID()
            val config = f.config.deepCopy().apply {
                remove("hand"); addProperty("bottles", 4); addProperty("pointsPerBottle", 10)
                if (durability != null) addProperty("durability", durability)
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:item.bottle-experience", "bottle", player, config, mapOf("theatron:item.details" to
                EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"$source"}"""))), outcomes::add)
            assertEquals(listOf(ItemExperienceContract.Request(player, f.ref, source, 40, 4, durability ?: 0)), f.experienceRequests)
            f.scheduler.advance(3)
            assertTrue(outcomes.isEmpty(), "Pending module operation must not emit positive output")
            f.experienceCompletion.complete(result); f.scheduler.advance(3)
            // The shared vocabulary: <entry>-<outcome code>, carrying the provider's detail.
            if (result.outcome() == AbilityOutcome.APPLIED) assertEquals(ExecutionOutcome.Completed("out"), outcomes.single())
            else assertEquals(ExecutionOutcome.Failed("item.bottle-experience-${result.outcome().code()}", result.detail()),
                outcomes.single())
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `bottling below the minimum points per bottle or without a source never submits`() {
        Fixture().use { f ->
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bottles", 4); addProperty("pointsPerBottle", 6) }
            assertThrows(IllegalArgumentException::class.java) {
                f.host.execute("theatron:item.bottle-experience", "bottle", UUID.randomUUID(), config, mapOf("theatron:item.details" to
                    EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}""")))) {}
            }
            assertTrue(f.experienceRequests.isEmpty())
        }
        Fixture().use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bottles", 4); addProperty("pointsPerBottle", 7) }
            f.host.execute("theatron:item.bottle-experience", "bottle", UUID.randomUUID(), config, mapOf("theatron:item.details" to
                EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("{}"))), outcomes::add)
            f.scheduler.advance(3)
            assertEquals("item.source-missing", (outcomes.single() as ExecutionOutcome.Failed).code)
            assertTrue(f.experienceRequests.isEmpty())
        }
    }

    @Test fun `bottling late completion cannot survive player provider generation or handle retirement`() {
        for (retirement in listOf("player", "provider", "generation", "handle")) Fixture().use { f ->
            val player = UUID.randomUUID()
            val outcomes = mutableListOf<ExecutionOutcome>()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bottles", 1); addProperty("pointsPerBottle", 7) }
            val handle = f.host.execute("theatron:item.bottle-experience", "retired-bottle", player, config, mapOf("theatron:item.details" to
                EntryValue.StructuredValue("theatron:item-observation", JsonParser.parseString("""{"sourceId":"${UUID.randomUUID()}"}"""))), outcomes::add)
            assertEquals(1, f.experienceRequests.size)
            when (retirement) {
                "player" -> f.host.retirePlayer(player)
                "provider" -> f.bindings.revoke(ItemExperienceContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle.close()
            }
            f.experienceCompletion.complete(ItemExperienceContract.Bottled(AbilityOutcome.APPLIED, "late")); f.scheduler.advance(5)
            assertTrue(outcomes.isEmpty(), retirement)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
            assertEquals(0, f.host.pendingJobs); assertEquals(0, f.scheduler.pending)
        }
    }

    /** A click on a placed custom block of `item`, answered by `binding` (Sprint 134 Ticket 05). */
    private fun blockInteraction(player: UUID, binding: String, item: RuntimeResourceReference,
                                 cell: BlockPosition = BlockPosition(UUID.fromString("12345678-1234-1234-1234-123456789abc"), 4, 70, -9)) =
        CustomBlockEventsContract.Occurrence(CustomBlockEventsContract.Kind.INTERACT, CustomBlockReference(cell, cell, item, 0),
            Optional.of(player), Optional.of(CustomBlockEventsContract.Interaction(CustomBlockEventsContract.Hand.MAIN,
                CustomBlockEventsContract.Click.RIGHT, false, binding)))

    @Test fun `custom block interaction roots on one Item and one binding and closes its module subscription`() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val config = f.config.deepCopy().apply { remove("hand"); addProperty("bindingId", "ring") }
            val handle = f.host.subscribe("theatron:item.block-interact", "bell", config, received::add)
            val subscription = f.blockSubscriptions.single()
            assertEquals(CustomBlockEventsContract.Kind.INTERACT, subscription.kind)
            assertEquals(f.ref, subscription.ref)
            assertTrue(f.subscriptions.isEmpty(), "a custom block root never subscribes to Item events")
            val player = UUID.randomUUID()
            val cell = BlockPosition(UUID.randomUUID(), -3, 12, 40)
            subscription.callback.accept(blockInteraction(player, "knock", f.ref, cell))
            subscription.callback.accept(blockInteraction(player, "ring", RuntimeResourceReference("theatron:item", "item:other"), cell))
            f.scheduler.advance(2)
            assertTrue(received.isEmpty(), "another binding or another Item's block starts nothing")
            subscription.callback.accept(blockInteraction(player, "ring", f.ref, cell))
            f.scheduler.advance(2)
            assertEquals(player, received.single().playerId)
            assertEquals("out", received.single().output)
            assertEquals(EntryValue.StructuredValue(BlockPosition.TYPE_ID, cell.toJson()), received.single().values["theatron:item.block_position"])
            assertEquals(EntryValue.ReferenceValue("theatron:item", "item:first"), received.single().values["theatron:item.item"])
            handle.close()
            assertTrue(f.blockSubscriptions.isEmpty())
            subscription.callback.accept(blockInteraction(player, "ring", f.ref, cell))
            f.scheduler.advance(2)
            assertEquals(1, received.size)
            for (invalid in listOf(f.config.deepCopy().apply { remove("hand") },
                f.config.deepCopy().apply { remove("hand"); addProperty("bindingId", "ring the bell") })) {
                assertThrows(Exception::class.java) { f.host.subscribe("theatron:item.block-interact", "invalid", invalid) {} }
                assertTrue(f.blockSubscriptions.isEmpty())
            }
            assertEquals(0, f.host.instanceCount)
        }
    }

    @Test fun `custom block interaction graphs retire on program provider generation or handle loss to zero subscriptions`() {
        for (retirement in listOf("program", "provider", "generation", "handle")) Fixture(withPlayer = true).use { f ->
            val player = UUID.randomUUID()
            val received = mutableListOf<EventOccurrence>()
            var program: com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram? = null
            var handle: AutoCloseable? = null
            if (retirement == "handle") {
                handle = f.host.subscribe("theatron:item.block-interact", "bell", f.config.deepCopy().apply {
                    remove("hand"); addProperty("bindingId", "ring") }, received::add)
            } else {
                val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["bell","message"],"nodes":[
                    {"id":"bell","entryId":"theatron:item.block-interact","configuration":{"item":{"kind":"theatron:item","key":"item:first"},"bindingId":"ring"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                    {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Rang"},"execution":[],"inputs":[]}
                ]}""").asJsonObject
                val entries = f.artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
                    .associate { it.asJsonObject["id"].asString to it.asJsonObject }
                for (raw in graph.getAsJsonArray("nodes")) raw.asJsonObject.apply {
                    addProperty("revision", 1)
                    addProperty("entrySha256", CanonicalJson.digest(entries.getValue(get("entryId").asString)))
                }
                program = f.host.prepareGraph("bell", graph).also { it.stage(); it.activate() }
            }
            val callback = f.blockSubscriptions.single().callback
            callback.accept(blockInteraction(player, "ring", f.ref)); f.scheduler.advance(10)
            if (retirement == "handle") assertEquals(1, received.size) else assertEquals(listOf(player to "Rang"), f.messages, retirement)
            when (retirement) {
                "program" -> program!!.close()
                "provider" -> f.bindings.revoke(CustomBlockEventsContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle!!.close()
            }
            callback.accept(blockInteraction(player, "ring", f.ref)); f.scheduler.advance(10)
            assertTrue(f.blockSubscriptions.isEmpty(), retirement)
            if (retirement == "handle") assertEquals(1, received.size) else assertEquals(listOf(player to "Rang"), f.messages, retirement)
            if (retirement == "provider") { assertFalse(f.host.active); assertTrue(program!!.closed) }
            assertEquals(0, f.host.instanceCount, retirement)
            assertEquals(0, f.host.ownedResources, retirement)
            assertEquals(0, f.host.pendingJobs, retirement)
            assertEquals(0, f.scheduler.pending, retirement)
        }
    }

    /** An admitted interaction with placed furniture of `item`. */
    private fun furnitureInteraction(player: UUID, item: RuntimeResourceReference, sneaking: Boolean = false,
                                     instance: UUID = UUID.fromString("0f0e0d0c-0b0a-0908-0706-050403020100"),
                                     anchor: BlockPosition = BlockPosition(UUID.fromString("12345678-1234-1234-1234-123456789abc"), 4, 70, -9),
                                     state: String? = null) =
        FurnitureEventsContract.Occurrence(FurnitureEventsContract.Kind.INTERACTED, FurnitureReference(instance, anchor, item, 2, 0),
            Optional.of(player), Optional.of(FurnitureEventsContract.Interaction(UUID.randomUUID(), FurnitureEventsContract.Origin.HITBOX,
                FurnitureEventsContract.Hand.MAIN, sneaking, Optional.ofNullable(state))))

    @Test fun `furniture interaction roots on one Item with its sneaking filter and closes its module subscription`() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val standing = mutableListOf<EventOccurrence>()
            val handle = f.host.subscribe("theatron:item.furniture-interact", "chair", f.config.deepCopy().apply { remove("hand") }, received::add)
            f.host.subscribe("theatron:item.furniture-interact", "standing", f.config.deepCopy().apply {
                remove("hand"); addProperty("sneaking", "standing") }, standing::add)
            assertEquals(2, f.furnitureSubscriptions.size)
            val subscription = f.furnitureSubscriptions.first()
            assertEquals(FurnitureEventsContract.Kind.INTERACTED, subscription.kind)
            assertEquals(f.ref, subscription.ref)
            assertTrue(f.subscriptions.isEmpty() && f.blockSubscriptions.isEmpty(), "a furniture root subscribes to nothing else")
            val player = UUID.randomUUID()
            val instance = UUID.randomUUID()
            val anchor = BlockPosition(UUID.randomUUID(), -3, 12, 40)
            subscription.callback.accept(furnitureInteraction(player, RuntimeResourceReference("theatron:item", "item:other"), false, instance, anchor))
            f.scheduler.advance(2)
            assertTrue(received.isEmpty(), "another Item's furniture starts nothing")
            for (sub in f.furnitureSubscriptions.toList()) sub.callback.accept(furnitureInteraction(player, f.ref, true, instance, anchor))
            f.scheduler.advance(2)
            assertEquals(player, received.single().playerId)
            assertEquals("out", received.single().output)
            assertEquals(EntryValue.StructuredValue(BlockPosition.TYPE_ID, anchor.toJson()), received.single().values["theatron:item.block_position"])
            assertEquals(EntryValue.StringValue(instance.toString()), received.single().values["theatron:item.furniture_instance"])
            assertEquals(EntryValue.StringValue(""), received.single().values["theatron:item.furniture_state"], "furniture without states")
            assertEquals(EntryValue.ReferenceValue("theatron:item", "item:first"), received.single().values["theatron:item.item"])
            assertTrue(standing.isEmpty(), "a sneaking interaction never starts a standing-only root")
            for (sub in f.furnitureSubscriptions.toList()) {
                sub.callback.accept(furnitureInteraction(player, f.ref, false, instance, anchor, state = "chest:closed"))
            }
            f.scheduler.advance(2)
            assertEquals(2, received.size)
            assertEquals(EntryValue.StringValue("chest:closed"), received.last().values["theatron:item.furniture_state"], "the state it found")
            assertEquals(1, standing.size)
            handle.close()
            assertEquals(1, f.furnitureSubscriptions.size)
            subscription.callback.accept(furnitureInteraction(player, f.ref))
            f.scheduler.advance(2)
            assertEquals(2, received.size)
            val invalid = f.config.deepCopy().apply { remove("hand"); addProperty("sneaking", "crouching") }
            assertThrows(Exception::class.java) { f.host.subscribe("theatron:item.furniture-interact", "invalid", invalid) {} }
            assertEquals(1, f.furnitureSubscriptions.size)
            assertEquals(0, f.host.instanceCount)
        }
    }

    /** A committed state change of placed furniture of `item`, from `from` into `to`. */
    private fun furnitureStateChange(player: UUID, item: RuntimeResourceReference, from: String, to: String, instance: UUID, anchor: BlockPosition) =
        FurnitureEventsContract.Occurrence(FurnitureEventsContract.Kind.STATE_CHANGED, FurnitureReference(instance, anchor, item, 2, 3),
            Optional.of(player), Optional.empty(), Optional.of(FurnitureEventsContract.StateChange(UUID.randomUUID(), from, to)))

    @Test fun `furniture state roots on one Item's state changes with its into filter and closes its module subscription`() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val opened = mutableListOf<EventOccurrence>()
            val handle = f.host.subscribe("theatron:item.furniture-state", "any", f.config.deepCopy().apply { remove("hand") }, received::add)
            f.host.subscribe("theatron:item.furniture-state", "opened", f.config.deepCopy().apply {
                remove("hand"); addProperty("into", "chest:open") }, opened::add)
            assertEquals(2, f.furnitureSubscriptions.size)
            assertTrue(f.furnitureSubscriptions.all { it.kind == FurnitureEventsContract.Kind.STATE_CHANGED && it.ref == f.ref })
            assertTrue(f.subscriptions.isEmpty() && f.blockSubscriptions.isEmpty(), "a furniture state root subscribes to nothing else")
            val player = UUID.randomUUID()
            val instance = UUID.randomUUID()
            val anchor = BlockPosition(UUID.randomUUID(), 7, 65, -1)
            for (sub in f.furnitureSubscriptions.toList()) {
                sub.callback.accept(furnitureStateChange(player, RuntimeResourceReference("theatron:item", "item:other"), "chest:closed",
                    "chest:open", instance, anchor))
            }
            f.scheduler.advance(2)
            assertTrue(received.isEmpty() && opened.isEmpty(), "another Item's furniture starts nothing")
            for (sub in f.furnitureSubscriptions.toList()) sub.callback.accept(furnitureStateChange(player, f.ref, "chest:closed", "chest:open", instance, anchor))
            f.scheduler.advance(2)
            assertEquals(player, received.single().playerId)
            assertEquals(EntryValue.StructuredValue(BlockPosition.TYPE_ID, anchor.toJson()), received.single().values["theatron:item.block_position"])
            assertEquals(EntryValue.StringValue(instance.toString()), received.single().values["theatron:item.furniture_instance"])
            assertEquals(EntryValue.StringValue("chest:open"), received.single().values["theatron:item.furniture_state"])
            assertEquals(EntryValue.ReferenceValue("theatron:item", "item:first"), received.single().values["theatron:item.item"])
            assertEquals(1, opened.size)
            for (sub in f.furnitureSubscriptions.toList()) sub.callback.accept(furnitureStateChange(player, f.ref, "chest:open", "chest:closed", instance, anchor))
            f.scheduler.advance(2)
            assertEquals(2, received.size)
            assertEquals(1, opened.size, "a change into another state never starts a root filtered on chest:open")
            // An interaction is not a state change, even on the same Item.
            for (sub in f.furnitureSubscriptions.toList()) sub.callback.accept(furnitureInteraction(player, f.ref, false, instance, anchor))
            f.scheduler.advance(2)
            assertEquals(2, received.size)
            handle.close()
            assertEquals(1, f.furnitureSubscriptions.size)
            for (into in listOf("open", "Chest:Open", "chest:open state")) {
                val invalid = f.config.deepCopy().apply { remove("hand"); addProperty("into", into) }
                assertThrows(Exception::class.java) { f.host.subscribe("theatron:item.furniture-state", "invalid", invalid) {} }
            }
            assertEquals(1, f.furnitureSubscriptions.size)
        }
    }

    /** A player taking (no reason) or leaving (a reason) seat or bed `spot` of placed furniture of `item`. */
    private fun furnitureOccupancy(kind: FurnitureEventsContract.Kind, player: UUID, item: RuntimeResourceReference, spot: Int,
                                   instance: UUID, anchor: BlockPosition, reason: FurnitureEventsContract.Release? = null) =
        FurnitureEventsContract.Occurrence(kind, FurnitureReference(instance, anchor, item, 2, 0), Optional.of(player), Optional.empty(),
            Optional.empty(), Optional.of(FurnitureEventsContract.Occupancy(UUID.randomUUID(), spot, Optional.ofNullable(reason))))

    @Test fun `furniture occupancy roots on one Item's seats and beds with its spot and moment filters and closes every subscription`() {
        Fixture().use { f ->
            val all = mutableListOf<EventOccurrence>()
            val bedsLeft = mutableListOf<EventOccurrence>()
            val seats = mutableListOf<EventOccurrence>()
            val any = f.host.subscribe("theatron:item.furniture-occupancy", "any", f.config.deepCopy().apply { remove("hand") }, all::add)
            assertEquals(4, f.furnitureSubscriptions.size, "no filter: the four occupancy kinds")
            val bedsLeftHandle = f.host.subscribe("theatron:item.furniture-occupancy", "beds-left", f.config.deepCopy().apply {
                remove("hand"); addProperty("spot", "bed"); addProperty("moment", "left") }, bedsLeft::add)
            f.host.subscribe("theatron:item.furniture-occupancy", "seats", f.config.deepCopy().apply {
                remove("hand"); addProperty("spot", "seat") }, seats::add)
            assertEquals(listOf(FurnitureEventsContract.Kind.BED_LEFT), f.furnitureSubscriptions.drop(4).take(1).map { it.kind })
            assertEquals(setOf(FurnitureEventsContract.Kind.SEATED, FurnitureEventsContract.Kind.STOOD_UP),
                f.furnitureSubscriptions.drop(5).map { it.kind }.toSet())
            assertTrue(f.furnitureSubscriptions.all { it.ref == f.ref })
            assertTrue(f.subscriptions.isEmpty() && f.blockSubscriptions.isEmpty(), "an occupancy root subscribes to nothing else")
            val player = UUID.randomUUID()
            val instance = UUID.randomUUID()
            val anchor = BlockPosition(UUID.randomUUID(), 7, 65, -1)
            fun deliver(occurrence: FurnitureEventsContract.Occurrence) {
                for (sub in f.furnitureSubscriptions.toList()) if (sub.kind == occurrence.kind()) sub.callback.accept(occurrence)
                f.scheduler.advance(2)
            }
            deliver(furnitureOccupancy(FurnitureEventsContract.Kind.SEATED, player, RuntimeResourceReference("theatron:item", "item:other"),
                0, instance, anchor))
            assertTrue(all.isEmpty() && seats.isEmpty(), "another Item's furniture starts nothing")

            deliver(furnitureOccupancy(FurnitureEventsContract.Kind.SEATED, player, f.ref, 1, instance, anchor))
            val sat = all.single()
            assertEquals(player, sat.playerId)
            assertEquals(EntryValue.StructuredValue(BlockPosition.TYPE_ID, anchor.toJson()), sat.values["theatron:item.block_position"])
            assertEquals(EntryValue.StringValue(instance.toString()), sat.values["theatron:item.furniture_instance"])
            assertEquals(EntryValue.StringValue("seat"), sat.values["theatron:item.furniture_spot"])
            assertEquals(EntryValue.IntegerValue(1), sat.values["theatron:item.furniture_spot_index"])
            assertEquals(EntryValue.StringValue(""), sat.values["theatron:item.furniture_leave_reason"], "empty on entering")
            assertEquals(EntryValue.ReferenceValue("theatron:item", "item:first"), sat.values["theatron:item.item"])
            assertEquals(1, seats.size)
            deliver(furnitureOccupancy(FurnitureEventsContract.Kind.STOOD_UP, player, f.ref, 1, instance, anchor,
                FurnitureEventsContract.Release.FURNITURE_GONE))
            assertEquals(EntryValue.StringValue("furniture_gone"), all.last().values["theatron:item.furniture_leave_reason"])
            assertEquals(2, seats.size)
            assertTrue(bedsLeft.isEmpty(), "a seat is not a bed")

            deliver(furnitureOccupancy(FurnitureEventsContract.Kind.BED_ENTERED, player, f.ref, 3, instance, anchor))
            assertTrue(bedsLeft.isEmpty(), "lying down is not leaving")
            deliver(furnitureOccupancy(FurnitureEventsContract.Kind.BED_LEFT, player, f.ref, 3, instance, anchor,
                FurnitureEventsContract.Release.MORNING))
            assertEquals(4, all.size)
            assertEquals(EntryValue.StringValue("bed"), bedsLeft.single().values["theatron:item.furniture_spot"])
            assertEquals(EntryValue.IntegerValue(3), bedsLeft.single().values["theatron:item.furniture_spot_index"])
            assertEquals(EntryValue.StringValue("morning"), bedsLeft.single().values["theatron:item.furniture_leave_reason"])
            assertEquals(2, seats.size, "a bed is not a seat")

            // Nothing but occupancy starts it, even on the same Item.
            deliver(furnitureInteraction(player, f.ref, false, instance, anchor))
            assertEquals(4, all.size)
            any.close()
            bedsLeftHandle.close()
            assertEquals(2, f.furnitureSubscriptions.size, "closing a root closes every kind it subscribed")
            for ((key, value) in listOf("spot" to "any", "spot" to "chair", "moment" to "during", "moment" to "Left")) {
                val invalid = f.config.deepCopy().apply { remove("hand"); addProperty(key, value) }
                assertThrows(Exception::class.java) { f.host.subscribe("theatron:item.furniture-occupancy", "invalid", invalid) {} }
            }
            assertEquals(2, f.furnitureSubscriptions.size)
        }
    }

    @Test fun `furniture interaction graphs retire on program provider generation or handle loss to zero subscriptions`() {
        for (retirement in listOf("program", "provider", "generation", "handle")) Fixture(withPlayer = true).use { f ->
            val player = UUID.randomUUID()
            val received = mutableListOf<EventOccurrence>()
            var program: com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram? = null
            var handle: AutoCloseable? = null
            if (retirement == "handle") {
                handle = f.host.subscribe("theatron:item.furniture-interact", "chair", f.config.deepCopy().apply { remove("hand") }, received::add)
            } else {
                val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["chair","message"],"nodes":[
                    {"id":"chair","entryId":"theatron:item.furniture-interact","configuration":{"item":{"kind":"theatron:item","key":"item:first"}},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                    {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Sat"},"execution":[],"inputs":[]}
                ]}""").asJsonObject
                val entries = f.artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
                    .associate { it.asJsonObject["id"].asString to it.asJsonObject }
                for (raw in graph.getAsJsonArray("nodes")) raw.asJsonObject.apply {
                    addProperty("revision", 1)
                    addProperty("entrySha256", CanonicalJson.digest(entries.getValue(get("entryId").asString)))
                }
                program = f.host.prepareGraph("chair", graph).also { it.stage(); it.activate() }
            }
            val callback = f.furnitureSubscriptions.single().callback
            callback.accept(furnitureInteraction(player, f.ref)); f.scheduler.advance(10)
            if (retirement == "handle") assertEquals(1, received.size) else assertEquals(listOf(player to "Sat"), f.messages, retirement)
            when (retirement) {
                "program" -> program!!.close()
                "provider" -> f.bindings.revoke(FurnitureEventsContract.CAPABILITY.id())
                "generation" -> f.host.close()
                "handle" -> handle!!.close()
            }
            callback.accept(furnitureInteraction(player, f.ref)); f.scheduler.advance(10)
            assertTrue(f.furnitureSubscriptions.isEmpty(), retirement)
            if (retirement == "handle") assertEquals(1, received.size) else assertEquals(listOf(player to "Sat"), f.messages, retirement)
            if (retirement == "provider") { assertFalse(f.host.active); assertTrue(program!!.closed) }
            assertEquals(0, f.host.instanceCount, retirement)
            assertEquals(0, f.host.ownedResources, retirement)
            assertEquals(0, f.host.pendingJobs, retirement)
            assertEquals(0, f.scheduler.pending, retirement)
        }
    }

    private class Fixture(withPlayer: Boolean = false, withProbe: Boolean = false) : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val ref = RuntimeResourceReference("theatron:item", "item:first")
        val config = JsonParser.parseString("""{"item":{"kind":"theatron:item","key":"item:first"},"hand":"main"}""").asJsonObject
        var held = Optional.of(ItemReadContract.Snapshot(ref, "minecraft:paper", 3, "deployment-1"))
        val reads = mutableListOf<Pair<UUID, ItemReadContract.Hand>>()
        data class Subscription(val kind: ItemEventsContract.Kind, val ref: RuntimeResourceReference,
                                val callback: Consumer<ItemEventsContract.Occurrence>)
        val subscriptions = mutableListOf<Subscription>()
        data class BlockSubscription(val kind: CustomBlockEventsContract.Kind, val ref: RuntimeResourceReference,
                                     val callback: Consumer<CustomBlockEventsContract.Occurrence>)
        val blockSubscriptions = mutableListOf<BlockSubscription>()
        data class FurnitureSubscription(val kind: FurnitureEventsContract.Kind, val ref: RuntimeResourceReference,
                                         val callback: Consumer<FurnitureEventsContract.Occurrence>)
        val furnitureSubscriptions = mutableListOf<FurnitureSubscription>()
        val messages = mutableListOf<Pair<UUID, String>>()
        val effects = mutableListOf<PlayerEffectsContract.Request>()
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val admissions = mutableListOf<ItemInteractionContract.Request>()
        val admissionCompletion = java.util.concurrent.CompletableFuture<ItemInteractionContract.Result>()
        val cooldownRequests = mutableListOf<ItemCooldownContract.Request>()
        val projectileRequests = mutableListOf<ItemProjectileContract.Request>()
        val inventoryRequests = mutableListOf<ItemInventoryContract.Request>()
        val inventoryCompletion = java.util.concurrent.CompletableFuture<ItemInventoryContract.Result>()
        val projectileCompletion = java.util.concurrent.CompletableFuture<ItemProjectileContract.Result>()
        val cooldownCompletion = java.util.concurrent.CompletableFuture<ItemCooldownContract.Result>()
        val cooldownReads = mutableListOf<ItemCooldownKey>()
        var cooldownRead: (ItemCooldownKey) -> Boolean = { error("Unexpected named cooldown read") }
        val chargeRequests = mutableListOf<ItemChargeContract.Request>()
        val chargeCompletion = java.util.concurrent.CompletableFuture<ItemChargeContract.Result>()
        val experienceRequests = mutableListOf<ItemExperienceContract.Request>()
        val experienceCompletion = java.util.concurrent.CompletableFuture<ItemExperienceContract.Bottled>()
        val artifacts = (listOf("item") + (if (withPlayer) listOf("player") else emptyList()) +
            (if (withProbe) listOf("itemProbe") else emptyList())).map { name ->
            ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
                JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
                HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        }
        val host: GenerationHost
        init {
            bindings.provide(ContractKey(ItemInventoryContract.CAPABILITY.id(), "1.0.0", ItemInventoryContract::class.java),
                ItemInventoryContract { request ->
                    inventoryRequests.add(request)
                    EffectOperation(UUID.randomUUID(), inventoryCompletion)
                })
            bindings.provide(ContractKey(ItemProjectileContract.CAPABILITY.id(), "1.0.0", ItemProjectileContract::class.java),
                ItemProjectileContract { request ->
                    projectileRequests.add(request)
                    EffectOperation(UUID.randomUUID(), projectileCompletion)
                })
            bindings.provide(ContractKey("theatron:item-experience", "2.0.0", ItemExperienceContract::class.java),
                ItemExperienceContract { request ->
                    experienceRequests.add(request)
                    EffectOperation(UUID.randomUUID(), experienceCompletion)
                })
            bindings.provide(ContractKey("theatron:item-charges", "1.0.0", ItemChargeContract::class.java),
                ItemChargeContract { request ->
                    chargeRequests.add(request)
                    EffectOperation(UUID.randomUUID(), chargeCompletion)
                })
            bindings.provide(ContractKey("theatron:item-cooldowns", "1.0.0", ItemCooldownContract::class.java),
                ItemCooldownContract { request ->
                    cooldownRequests.add(request)
                    EffectOperation(UUID.randomUUID(), cooldownCompletion)
                })
            bindings.provide(ContractKey(ItemInteractionContract.CAPABILITY.id(), ItemInteractionContract.VERSION, ItemInteractionContract::class.java),
                ItemInteractionContract { request ->
                    admissions.add(request)
                    EffectOperation(UUID.randomUUID(), admissionCompletion)
                })
            if (withPlayer) {
                bindings.provideUnusedPlayerReads()
                bindings.providePlayerEffects { request ->
                    effects.add(request)
                    EffectOperation(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(PlayerEffectsContract.Result.APPLIED))
                }
                bindings.provide(ContractKey(FlowExtensionContract.CAPABILITY.id(), FlowExtensionContract.VERSION, FlowExtensionContract::class.java),
                    object : FlowExtensionContract {
                        override fun onJoin(listener: java.util.function.BiConsumer<UUID, String>) = Registration {}
                        override fun message(player: UUID, message: String) { messages.add(player to message) }
                    })
            }
            bindings.provide(ContractKey(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION, ItemReadContract::class.java),
                object : ItemReadContract {
                    override fun read(player: UUID, hand: ItemReadContract.Hand): Optional<ItemReadContract.Snapshot> {
                        reads.add(player to hand)
                        return held
                    }
                    override fun cooldownReady(key: ItemCooldownKey): Boolean {
                        cooldownReads.add(key)
                        return cooldownRead(key)
                    }
                })
            bindings.provide(ContractKey(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION, ItemEventsContract::class.java),
                ItemEventsContract { kind, reference, callback ->
                    val sub = Subscription(kind, reference, callback); subscriptions.add(sub)
                    Registration { subscriptions.remove(sub) }
                })
            bindings.provide(ContractKey(CustomBlockEventsContract.CAPABILITY.id(), CustomBlockEventsContract.VERSION, CustomBlockEventsContract::class.java),
                CustomBlockEventsContract { kind, reference, callback ->
                    val sub = BlockSubscription(kind, reference, callback); blockSubscriptions.add(sub)
                    Registration { blockSubscriptions.remove(sub) }
                })
            bindings.provide(ContractKey(FurnitureEventsContract.CAPABILITY.id(), FurnitureEventsContract.VERSION, FurnitureEventsContract::class.java),
                FurnitureEventsContract { kind, reference, callback ->
                    val sub = FurnitureSubscription(kind, reference, callback); furnitureSubscriptions.add(sub)
                    Registration { furnitureSubscriptions.remove(sub) }
                })
            host = GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, diagnostics::add)
        }
        override fun close() { host.close() }
    }
}
