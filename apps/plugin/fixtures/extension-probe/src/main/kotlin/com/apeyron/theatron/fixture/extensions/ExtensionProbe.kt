package com.apeyron.theatron.fixture.extensions

import com.apeyron.theatron.api.ModuleContext
import com.apeyron.theatron.api.TheatronModule
import com.apeyron.theatron.api.extensions.ExtensionRuntimeService
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.papermc.paper.command.brigadier.Commands
import org.bukkit.event.EventHandler
import org.bukkit.event.EventPriority
import org.bukkit.event.Listener
import org.bukkit.event.player.PlayerQuitEvent
import java.nio.file.Files

/** Test-only module. The harness supplies admission authority and explicit fixture configuration. */
class ExtensionProbe : TheatronModule, Listener {
    private lateinit var context: ModuleContext
    private var generation = 0L
    private var runtime: RuntimeGeneration? = null
    override fun onLoad(context: ModuleContext) { this.context = context }
    override fun onEnable() {
        context.listeners().register(this)
        context.commands().contribute(Commands.literal("extension-probe")
            .requires { it.sender.hasPermission("theatron.admin") }
            .then(Commands.literal("activate").executes { activate(); 1 })
            .then(Commands.literal("attach").executes { attach(); 1 })
            .then(Commands.literal("status").executes { status(); 1 })
            .then(Commands.literal("dialogue-choose").then(Commands.argument("player", com.mojang.brigadier.arguments.StringArgumentType.word()).executes {
                dialogue(com.mojang.brigadier.arguments.StringArgumentType.getString(it, "player"), "choose"); 1 }))
            .then(Commands.literal("dialogue-next").then(Commands.argument("player", com.mojang.brigadier.arguments.StringArgumentType.word()).executes {
                dialogue(com.mojang.brigadier.arguments.StringArgumentType.getString(it, "player"), "next"); 1 }))
            .then(Commands.literal("dialogue-close").then(Commands.argument("player", com.mojang.brigadier.arguments.StringArgumentType.word()).executes {
                dialogue(com.mojang.brigadier.arguments.StringArgumentType.getString(it, "player"), "close"); 1 })))
        context.logger().info("EXTENSION_PROBE ready")
    }
    private fun dialogue(name: String, operation: String) {
        val player = org.bukkit.Bukkit.getPlayerExact(name) ?: error("Probe player is offline")
        val conversations = context.capabilities().require(com.apeyron.theatron.api.conversation.ConversationProvider.CAPABILITY)
        when (operation) {
            "choose" -> check(conversations.choose(player, "yes")) { "Dialogue choice was refused" }
            "next" -> check(conversations.choose(player, "__continue")) { "Dialogue continuation was refused" }
            else -> conversations.clear(player)
        }
        context.logger().info("EXTENSION_PROBE dialogue-$operation player=$name")
    }

    private fun activate() {
        val folder = context.dataFolder().toPath()
        val release = JsonParser.parseString(Files.readString(folder.resolve("admitted-release.json"))).asJsonObject
        context.capabilities().require(ExtensionRuntimeService.CAPABILITY)
            .activate(++generation, listOf(ArtifactRequest(folder.resolve("example.jar"), release)))
            .whenComplete { activated, failure ->
                context.mainThread().execute {
                    if (failure != null) { context.logger().log(java.util.logging.Level.SEVERE, "EXTENSION_PROBE activation-failed", failure); return@execute }
                    runtime = activated
                    activated.subscribe("example:arrival", "welcome-trigger", JsonObject(), ::welcome)
                    context.logger().info("EXTENSION_PROBE active generation=$generation")
                }
            }
    }
    private fun attach() {
        check(runtime == null) { "Probe is already attached" }
        val installed = context.capabilities().require(ExtensionRuntimeService.CAPABILITY).current().orElseThrow()
        check(installed.active) { "Installed host is not active" }
        runtime = installed
        installed.subscribe("example:arrival", "welcome-trigger", JsonObject(), ::welcome)
        context.logger().info("EXTENSION_PROBE attached")
    }
    private fun welcome(event: EventOccurrence) {
        check(event.output == "out") { "Unexpected arrival output" }
        val current = runtime ?: error("No active runtime")
        if (!current.condition("example:named_player", event.playerId, JsonObject(), event.values)) return
        val value = current.value("example:welcome_text", event.playerId, JsonObject(), event.values)
        current.execute("example:message", "welcome-message", event.playerId, JsonObject(), mapOf("example:welcome_text" to value)) { outcome ->
            check(outcome == ExecutionOutcome.Completed("out")) { "Welcome action failed: $outcome" }
            current.execute("example:display", "welcome-display", event.playerId,
                JsonObject().apply { addProperty("message", "Extension lifecycle probe") }, emptyMap()) { }
            context.logger().info("EXTENSION_PROBE executed player=${event.playerId}")
        }
    }
    private fun status() {
        val current = runtime ?: context.capabilities().require(ExtensionRuntimeService.CAPABILITY).current().orElseThrow()
        context.logger().info("EXTENSION_PROBE status active=${current.active} instances=${current.instanceCount} jobs=${current.pendingJobs} subscriptions=${current.subscriptionCount} resources=${current.ownedResources} tickMeanMs=${org.bukkit.Bukkit.getAverageTickTime()}")
    }
    @EventHandler(priority = EventPriority.MONITOR)
    fun onBlockBreak(event: org.bukkit.event.block.BlockBreakEvent) {
        val regions = context.capabilities().find(com.apeyron.theatron.api.region.RuntimeRegionRuntime.CAPABILITY).orElse(null) ?: return
        val block = event.block
        val at = com.apeyron.theatron.api.region.RegionProvider.Position(block.world.name, block.x, block.y, block.z)
        context.logger().info("EXTENSION_PROBE region-position player=${event.player.name} canceled=${event.isCancelled} at=$at containing=${regions.containing(at)} active=${regions.snapshot().map { "${it.resourceKey()}/${it.key()}/${it.world()}" }}")
    }
    @EventHandler(priority = EventPriority.MONITOR)
    fun onQuit(event: PlayerQuitEvent) {
        val current = runtime ?: context.capabilities().require(ExtensionRuntimeService.CAPABILITY).current().orElse(null) ?: return
        check(current.instanceCount == 0 && current.pendingJobs == 0 && current.queuedEvents == 0) { "Player resources survived quit" }
        context.logger().info("EXTENSION_PROBE quit-clean player=${event.player.name}")
    }
    override fun onDisable() {
        val current = runtime ?: return
        check(!current.active && current.instanceCount == 0 && current.pendingJobs == 0 && current.subscriptionCount == 0 && current.ownedResources == 0) { "Extension resources survived kernel shutdown" }
        context.logger().info("EXTENSION_PROBE shutdown-clean")
    }
}
