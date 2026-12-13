package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.story.StoryExtensionContract
import com.apeyron.theatron.api.story.StoryExternalContract
import com.apeyron.theatron.api.story.StoryState
import com.apeyron.theatron.api.story.StoryWriteContract
import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer


/** Shared actual-artifact fixture for Story reads and their generic comparison consumers. */
internal class FirstPartyStoryFixture(extraPackages: List<String> = emptyList(), configurePlayerEffects: (ModuleBindings) -> Unit = { it.providePlayerEffects() }, configure: (ModuleBindings) -> Unit = {}) : AutoCloseable {
    val scheduler = TestScheduler()
    val bindings = ModuleBindings(scheduler).also(configurePlayerEffects)
    val diagnostics = mutableListOf<RuntimeDiagnostic>()
    val listeners = linkedSetOf<BiConsumer<UUID, String>>()
    val messages = mutableListOf<Pair<UUID, String>>()
    val values = mutableMapOf<Pair<UUID, String>, StoryValues.Value>()
    val writes = mutableListOf<StoryWriteContract.Request>()
    var writeCompletion = java.util.concurrent.CompletableFuture<StoryState.MutationResult>()
    val reads = mutableListOf<Pair<UUID, String>>()
    val artifacts = (listOf("story", "player", "logic", "text") + extraPackages).map { name -> ArtifactVerifier.verify(
        ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
        HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt())) }
    val entries = artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
        .associate { it.asJsonObject["id"].asString to it.asJsonObject }
    val host: GenerationHost
    init {
        bindings.provideUnusedPlayerReads()
        bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>): Registration {
                listeners.add(listener); return Registration { listeners.remove(listener) }
            }
            override fun message(player: UUID, message: String) { messages.add(player to message) }
        })
        bindings.provide(ContractKey("theatron:story", StoryExtensionContract.VERSION, StoryExtensionContract::class.java), StoryExtensionContract { player, reference ->
            reads.add(player to reference.key())
            StoryValues.ValueSnapshot(values[player to reference.key()] ?: error("Missing fixture variable"), 1)
        })
        bindings.provide(ContractKey("theatron:story-external", StoryExternalContract.VERSION, StoryExternalContract::class.java), StoryExternalContract { player, reference ->
            reads.add(player to reference.key())
            values[player to reference.key()] ?: error("Missing fixture external binding")
        })
        bindings.provide(ContractKey("theatron:story-writes", StoryWriteContract.VERSION, StoryWriteContract::class.java), StoryWriteContract { request ->
            writes.add(request)
            EffectOperation(UUID.randomUUID(), writeCompletion)
        })
        configure(bindings)
        host = GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, diagnostics::add)
    }
    fun configuration(type: String, key: String = type) = JsonParser.parseString(
        """{"variable":{"kind":"theatron:variable.$type","key":"story:$key"}}""").asJsonObject
    fun graph(): JsonObject {
        val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","branch","message"],"nodes":[
            {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
            {"id":"flag","entryId":"theatron:story.boolean","configuration":{},"execution":[],"inputs":[]},
            {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"message","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"flag","output":"result"}]},
            {"id":"phase","entryId":"theatron:story.enum","configuration":{},"execution":[],"inputs":[]},
            {"id":"message","entryId":"theatron:player.message","configuration":{},"execution":[],"inputs":[{"context":"theatron:player.message_text","node":"phase","output":"result"}]}
        ]}""").asJsonObject
        for (raw in graph.getAsJsonArray("nodes")) {
            val node = raw.asJsonObject
            val id = node["entryId"].asString
            if (id.startsWith("theatron:story.")) node.add("configuration", configuration(id.substringAfterLast('.')))
            node.addProperty("revision", 1); node.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(id)))
        }
        return graph
    }
    override fun close() { host.close() }
}
