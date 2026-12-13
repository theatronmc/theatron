package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Bukkit;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BiConsumer;
import static org.junit.jupiter.api.Assertions.*;

final class ItemNamedCooldownGraphTest {
    @Test void verifiedGraphReadsAndSetsRealItemCooldownAcrossNativeObservations() throws Exception {
        MockBukkit.mock();
        try {
            var source = ContentRuntimeFixture.plan();
            String key = "theatron:lightning_sword";
            var item = source.items().get(key);
            var plain = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(),
                item.components(), List.of(), item.persistentData(), List.of());
            var plan = new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(), Map.of(key, plain), Map.of());
            var now = new AtomicLong(1_000);
            var tick = new AtomicInteger();
            var plugin = MockBukkit.createMockPlugin();
            try (var active = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
                 var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get,
                     failure -> fail(failure), () -> null, now::get);
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                MockBukkit.getMock().getPluginManager().registerEvents(runtime, plugin);
                var player = MockBukkit.getMock().addPlayer();
                player.getInventory().setItemInMainHand(active.createItem(key, 1));
                var original = player.getInventory().getItemInMainHand().clone();
                var messages = new ArrayList<String>();
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                modules.provideCapability(ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(PlayerReadContract.CAPABILITY, new PlayerReadContract() {
                    @Override public boolean hasPermission(UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
                modules.provideCapability(PlayerEffectsContract.CAPABILITY, request -> { throw new AssertionError("Unexpected Player effect"); });
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { throw new AssertionError("Graph must observe Item, not join"); }
                    @Override public void message(UUID actor, String message) {
                        assertEquals(player.getUniqueId(), actor);
                        messages.add(message);
                    }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules, System.getProperty("theatron.target"),
                    Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "logic", "player")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")),
                        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        MockBukkit.getMock().getScheduler().performOneTick();
                        Thread.sleep(1);
                    }
                    assertTrue(activation.isDone(), "Verified artifact admission must complete");
                    var host = activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(entry -> entries.put(entry.getAsJsonObject().get("id").getAsString(), entry.getAsJsonObject())));
                    var graph = JsonParser.parseString("""
                        {"protocol":1,"scope":"player","executionOrder":["click","branch","refused","set","cast"],"nodes":[
                          {"id":"click","entryId":"theatron:item.interact","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"}},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
                          {"id":"ready","entryId":"theatron:item.cooldown-ready","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"name":"theatron:spell"},"execution":[],"inputs":[]},
                          {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"set","input":"in"},{"output":"no","node":"refused","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"ready","output":"result"}]},
                          {"id":"set","entryId":"theatron:item.set-cooldown","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"name":"theatron:spell","ticks":20},"execution":[{"output":"out","node":"cast","input":"in"}],"inputs":[]},
                          {"id":"cast","entryId":"theatron:player.message","configuration":{"message":"cast"},"execution":[],"inputs":[]},
                          {"id":"refused","entryId":"theatron:player.message","configuration":{"message":"refused"},"execution":[],"inputs":[]}
                        ]}
                        """).getAsJsonObject();
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var program = host.prepareGraph("named-cooldown", graph);
                    program.stage(); program.activate();
                    long[] times = {1_000, 1_001, 2_000};
                    var expected = List.of("cast", "refused", "cast");
                    for (int index = 0; index < times.length; index++) {
                        now.set(times[index]); tick.incrementAndGet();
                        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR,
                            player.getInventory().getItemInMainHand(), null, BlockFace.SELF, EquipmentSlot.HAND);
                        event.setUseItemInHand(Event.Result.ALLOW);
                        MockBukkit.getMock().getPluginManager().callEvent(event);
                        MockBukkit.getMock().getScheduler().performTicks(20);
                        assertEquals(expected.subList(0, index + 1), messages);
                        assertEquals(original, player.getInventory().getItemInMainHand());
                    }
                    program.close();
                }
            }
        } finally { MockBukkit.unmock(); }
    }
}
