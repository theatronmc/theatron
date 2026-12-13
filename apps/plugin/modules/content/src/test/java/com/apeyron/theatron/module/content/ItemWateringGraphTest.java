package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemExperienceContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.type.Farmland;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * The documented watering program through verified JARs, the real coordinator, Content's admission and
 * charges, and World's block-operation runtime: right click farmland, admitted use, spend one charge, water,
 * and when there is nothing to water restore the charge. Every charge change the program asks is recorded
 * on its way to Content. MockBukkit 26.2 models farmland moisture and 1.21.4 does not, so the case that
 * waters is skipped there; the refund with no farmland and the empty can run on both.
 */
@org.junit.jupiter.api.Timeout(120)
final class ItemWateringGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final NamespacedKey CHARGES = NamespacedKey.fromString("theatron:item_charges");

    @Test void dryFarmlandCostsOneChargeAndIsWateredWhileMoistFarmlandIsRefundedWithNoBlockChanged(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            // Asked once the server is mocked: block data needs one.
            assumeTrue(Material.FARMLAND.createBlockData() instanceof Farmland, "MockBukkit 1.21.4 models no farmland moisture");
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) stage.farmland(8 + dx, 63, 8 + dz, 0);
            var gardener = stage.gardener(3);
            stage.click(gardener, 8, 63, 8);
            assertEquals(2, stage.charges(gardener), "one charge, spent before watering");
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) assertEquals(7, stage.moisture(8 + dx, 63, 8 + dz));
            assertEquals(9, stage.changes.size(), "each farmland asked protection once");
            assertEquals(List.of("-1 APPLIED"), stage.charged, "watered: nothing was restored");
            assertTrue(stage.failures().isEmpty(), stage.diagnostics.toString());

            // Everything around is moist now: nothing to water, so the charge spent first comes back.
            stage.changes.clear(); stage.charged.clear();
            stage.click(gardener, 8, 63, 8);
            assertEquals(List.of("-1 APPLIED", "1 APPLIED"), stage.charged, "spent, then restored on the same source");
            assertEquals(2, stage.charges(gardener), "net zero");
            assertTrue(stage.changes.isEmpty(), "no block changed or was asked about");
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) assertEquals(7, stage.moisture(8 + dx, 63, 8 + dz));
            assertTrue(stage.failures().isEmpty(), stage.diagnostics.toString());
        });
    }

    @Test void withNoFarmlandTheSpentChargeIsRestoredAndAnEmptyCanIsRefusedBeforeAnyBlockChanges(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            // Only dirt around the click: nothing to water, and the charge the program spent first is given back.
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) for (int y = 62; y <= 63; y++)
                stage.world.getBlockAt(8 + dx, y, 8 + dz).setType(Material.DIRT);
            var gardener = stage.gardener(3);
            stage.click(gardener, 8, 63, 8);
            assertEquals(List.of("-1 APPLIED", "1 APPLIED"), stage.charged);
            assertEquals(3, stage.charges(gardener), "spent, then restored: net zero");
            assertTrue(stage.changes.isEmpty());
            assertEquals(Material.DIRT, stage.world.getBlockAt(8, 63, 8).getType());
            assertTrue(stage.failures().isEmpty(), stage.diagnostics.toString());

            // An empty can over dry farmland: the spend refuses it before watering, so no block is asked about or changes.
            for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) stage.farmland(8 + dx, 63, 8 + dz, 0);
            stage.charged.clear();
            var empty = stage.gardener(0);
            stage.click(empty, 8, 63, 8);
            assertEquals(List.of("-1 INSUFFICIENT"), stage.charged, "refused, and nothing after it ran: no restore");
            assertEquals(0, stage.charges(empty));
            assertTrue(stage.changes.isEmpty(), "watering never started");
            if (Material.FARMLAND.createBlockData() instanceof Farmland) assertEquals(0, stage.moisture(8, 63, 8));
            assertEquals(1, stage.count("item.charges-insufficient"), stage.diagnostics.toString());
            assertEquals(1, stage.failures().size(), stage.diagnostics.toString());
        });
    }

    /** INTERACT root, admission, one charge, watering; its Nothing to water port restores that charge. */
    private static JsonObject program() {
        String item = "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}";
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","spend","water","restore"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"water"},"execution":[{"output":"out","node":"spend","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"spend","entryId":"theatron:item.spend-charges","configuration":{"item":ITEM,"amount":1},"execution":[{"output":"out","node":"water","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"water","entryId":"theatron:farming.water","configuration":{"radius":1,"moisture":7},"execution":[{"output":"nothing","node":"restore","input":"in"}],"inputs":[{"context":"theatron:farming.details","node":"click","output":"details"}]},
              {"id":"restore","entryId":"theatron:item.restore-charges","configuration":{"item":ITEM,"amount":1},"execution":[],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]}
            ]}
            """.replace("ITEM", item)).getAsJsonObject();
    }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        final ServerMock server; final org.bukkit.World world; final ActiveContentRuntime active; final AtomicInteger tick;
        final List<String> diagnostics;
        /** Every charge change the program asked, as "delta result". */
        final List<String> charged;
        /** Every block change World asked protection for. */
        final List<EntityChangeBlockEvent> changes = new ArrayList<>();
        private int gardeners;
        private PlayerMock current;
        Stage(ServerMock server, org.bukkit.World world, ActiveContentRuntime active, AtomicInteger tick, List<String> diagnostics,
              List<String> charged) {
            this.server = server; this.world = world; this.active = active; this.tick = tick; this.diagnostics = diagnostics;
            this.charged = charged;
        }
        /** A fresh player at (8.5, 64, 4.5) holding the can with {@code charges}; the previous one leaves. */
        PlayerMock gardener(int charges) {
            if (current != null && current.isOnline()) current.disconnect();
            var player = server.addPlayer("Gardener" + (++gardeners));
            player.teleport(new Location(world, 8.5, 64, 4.5));
            var can = active.createItem(KEY, 1);
            var meta = can.getItemMeta();
            meta.getPersistentDataContainer().set(CHARGES, PersistentDataType.INTEGER, charges);
            can.setItemMeta(meta);
            player.getInventory().setItemInMainHand(can);
            current = player;
            return player;
        }
        /** Farmland at the moisture given, where MockBukkit models moisture. */
        void farmland(int x, int y, int z, int moisture) {
            var block = world.getBlockAt(x, y, z);
            block.setType(Material.FARMLAND);
            if (block.getBlockData() instanceof Farmland data) { data.setMoisture(moisture); block.setBlockData(data); }
        }
        int moisture(int x, int y, int z) { return ((Farmland) world.getBlockAt(x, y, z).getBlockData()).getMoisture(); }
        /** The player's right click on the block's top, then time for the watering job to finish. */
        void click(PlayerMock player, int x, int y, int z) {
            tick.incrementAndGet();
            server.getPluginManager().callEvent(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
                player.getInventory().getItemInMainHand(), world.getBlockAt(x, y, z), BlockFace.UP, EquipmentSlot.HAND));
            server.getScheduler().performTicks(20);
        }
        int charges(PlayerMock player) {
            return player.getInventory().getItemInMainHand().getItemMeta().getPersistentDataContainer().get(CHARGES, PersistentDataType.INTEGER);
        }
        List<String> failures() { return diagnostics.stream().filter(message -> message.contains("execution.action-failed")).toList(); }
        long count(String code) { return failures().stream().filter(message -> message.contains(code)).count(); }
    }

    private static void run(Path directory, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("garden");
            // MockBukkit reports only explicitly loaded chunks as loaded, and World never loads one.
            world.loadChunk(0, 0, true);
            var plugin = MockBukkit.createMockPlugin();
            var diagnostics = new ArrayList<String>();
            plugin.getLogger().addHandler(new java.util.logging.Handler() {
                @Override public void publish(java.util.logging.LogRecord record) {
                    if (record.getMessage() != null && record.getMessage().startsWith("[Extensions]")) diagnostics.add(record.getMessage());
                }
                @Override public void flush() {}
                @Override public void close() {}
            });
            var tick = new AtomicInteger();
            var source = ContentRuntimeFixture.plan();
            var item = source.items().get(KEY);
            var can = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
                List.of(new ContentPlan.ChargeCapability("theatron:charges", 3, ContentPlan.ChargeExhaustion.INERT)), item.persistentData(),
                List.of(new ContentPlan.InteractionBinding("water", Optional.empty(), 0, false)));
            var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), new ContentPlan(source.acquiredDeploymentId(),
                source.presentationInputHash(), Map.of(KEY, can), Map.of(),
                List.of(new ItemInteractionProgram(KEY, "water", "click", ItemEventsContract.Kind.INTERACT))));
            var main = new MainThread() {
                @Override public void execute(Runnable task) { task.run(); }
                @Override public Registration later(long delay, Runnable task) {
                    var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
                }
                @Override public Registration repeating(long delay, long period, Runnable task) {
                    var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
                }
            };
            var blocks = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread,
                System::nanoTime, (block, tool) -> true, report -> {});
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                server.getPluginManager().registerEvents(runtime, plugin);
                server.getPluginManager().registerEvents(blocks, plugin);
                var charged = new ArrayList<String>();
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                // Content's own charge path, with every change recorded on its way.
                modules.provideCapability(ItemChargeContract.CAPABILITY, request -> {
                    var operation = runtime.mutate(request);
                    charged.add(request.delta() + " " + operation.getCompletion().toCompletableFuture().getNow(null));
                    return operation;
                });
                modules.provideCapability(ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(WorldBlockOperationsContract.CAPABILITY, blocks);
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { fail("No message action expected"); }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "farming")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone(), "Verified artifact admission must complete");
                    var host = activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    var graph = program();
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var program = host.prepareGraph("item-watering", graph);
                    program.stage(); program.activate();
                    var stage = new Stage(server, world, active, tick, diagnostics, charged);
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityChangeBlockEvent event) { stage.changes.add(event); }
                    }, plugin);
                    try { scenario.run(stage); } finally { program.close(); }
                }
            } finally { blocks.close(); }
        } finally { MockBukkit.unmock(); }
    }
}
