package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Area mining through real verified JARs, the real coordinator, real Item admission and World's
 * block-operation runtime. MockBukkit cannot evaluate native tool rules (Block#isPreferredTool
 * throws), so the World runtime is built here with a permissive tool rule instead of WorldModule's;
 * everything else — selection, budget, protection event, causation — is production code.
 */
@org.junit.jupiter.api.Timeout(120)
final class ItemAreaMiningGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String MINING = "theatron:farming.area-mining";

    @Test void aNativeBreakMinesItsAreaAndNoBreakTheJobGeneratedStartsAreaMiningAgain(@TempDir Path directory) throws Exception {
        // Two bindings of one Item mine on BREAK: one owns the job, the other is refused by the one-job budget
        // and is idle when the job's breaks arrive, so they reach it; causation refuses every one of them.
        run(directory, Map.of("echo", program("echo"), "mine", program("mine")), stage -> {
            var miner = stage.miner(8, 8);
            stage.fill(8, 8, 3);
            stage.breakNatively(miner, 8, 8);
            stage.server.getScheduler().performTicks(60);
            // The 3×3 around the origin is mined; the ring beyond, which any nested job would reach, is untouched.
            for (int x = 5; x <= 11; x++) for (int z = 5; z <= 11; z++) {
                boolean inner = Math.abs(x - 8) <= 1 && Math.abs(z - 8) <= 1;
                assertEquals(inner ? Material.AIR : Material.STONE, stage.world.getBlockAt(x, 64, z).getType(), x + "," + z);
            }
            assertTrue(stage.broken.values().stream().allMatch(count -> count == 1), "every block broke once: " + stage.broken);
            assertEquals(9, stage.broken.size());
            // One native BREAK roots the chain; each of the eight generated ones carries the job's frame.
            assertEquals(9, stage.breaks.size());
            assertTrue(stage.breaks.getFirst().causation().isEmpty());
            var frames = stage.breaks.stream().skip(1).map(occurrence -> occurrence.causation().orElseThrow()).toList();
            String owner = frames.getFirst().binding().orElseThrow();
            assertTrue(Set.of("echo", "mine").contains(owner));
            for (var frame : frames) {
                assertEquals(1, frame.depth()); assertEquals(Optional.of(MINING), frame.ability());
                assertEquals(List.of(MINING), frame.generators());
                assertEquals(Optional.of(ITEM), frame.item()); assertEquals(Optional.of(owner), frame.binding());
                assertEquals(frames.getFirst().chainId(), frame.chainId());
            }
            assertEquals(1, stage.count("farming.area-mining-insufficient-resource"), stage.diagnostics.toString());
            assertTrue(stage.count("farming.area-mining-denied") >= 1, stage.diagnostics.toString());
            assertTrue(stage.diagnostics.stream().filter(message -> message.contains("execution.action-failed")).allMatch(message ->
                message.contains("farming.area-mining-insufficient-resource") || message.contains("farming.area-mining-denied")),
                stage.diagnostics.toString());
        });
    }

    @Test void twoPlayersMiningOverlappingAreasAtOnceBreakEveryBlockExactlyOnce(@TempDir Path directory) throws Exception {
        run(directory, Map.of("mine", program("mine")), stage -> {
            var first = stage.miner(8, 8);
            var second = stage.miner(9, 8);
            stage.fill(8, 8, 3);
            // Both native breaks in the same tick, before either job has started.
            stage.breakNatively(first, 8, 8);
            assertTrue(second.breakBlock(stage.world.getBlockAt(9, 64, 8)));
            stage.server.getScheduler().performTicks(60);
            for (int x = 5; x <= 11; x++) for (int z = 5; z <= 11; z++) {
                boolean mined = x >= 7 && x <= 10 && z >= 7 && z <= 9;
                assertEquals(mined ? Material.AIR : Material.STONE, stage.world.getBlockAt(x, 64, z).getType(), x + "," + z);
            }
            // Four cells are in both areas; whichever job reached one second found it changed and skipped it.
            assertEquals(12, stage.broken.size());
            assertTrue(stage.broken.values().stream().allMatch(count -> count == 1), "no block broke twice: " + stage.broken);
            var chains = stage.breaks.stream().flatMap(occurrence -> occurrence.causation().stream())
                .map(AbilityCausation::chainId).distinct().count();
            assertEquals(2, chains, "each player's job is its own chain");
            assertTrue(stage.diagnostics.stream().noneMatch(message -> message.contains("execution.action-failed")), stage.diagnostics.toString());
        });
    }

    /** BREAK root, admission, then area mining of radius 1 around the broken block. */
    private static JsonObject program(String binding) {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["break","use","mine"],"nodes":[
              {"id":"break","entryId":"theatron:item.break","configuration":{"item":{"kind":"theatron:item","key":"%1$s"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"%1$s"},"bindingId":"%2$s"},"execution":[{"output":"out","node":"mine","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"break","output":"details"}]},
              {"id":"mine","entryId":"%3$s","configuration":{"radius":1},"execution":[],"inputs":[{"context":"theatron:farming.details","node":"break","output":"details"}]}
            ]}""".formatted(KEY, binding, MINING)).getAsJsonObject();
    }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        final ServerMock server; final org.bukkit.plugin.Plugin plugin; final org.bukkit.World world;
        final ActiveContentRuntime active; final AtomicInteger tick; final List<String> diagnostics;
        final List<ItemEventsContract.Occurrence> breaks = new ArrayList<>();
        /** Uncancelled break events per position, as a drop-granting plugin would count them. */
        final Map<List<Integer>, Integer> broken = new HashMap<>();
        Stage(ServerMock server, org.bukkit.plugin.Plugin plugin, org.bukkit.World world, ActiveContentRuntime active,
              AtomicInteger tick, List<String> diagnostics) {
            this.server = server; this.plugin = plugin; this.world = world; this.active = active; this.tick = tick; this.diagnostics = diagnostics;
        }
        /** A player above (x, 64, z), looking straight down at it with the Item in hand. */
        PlayerMock miner(int x, int z) {
            var miner = server.addPlayer();
            miner.teleport(new Location(world, x + 0.5, 66, z + 0.5, 0, 90));
            miner.getInventory().setItemInMainHand(active.createItem(KEY, 1));
            return miner;
        }
        void fill(int x, int z, int radius) {
            // MockBukkit reports only explicitly loaded chunks as loaded, and World never loads one.
            world.loadChunk(x >> 4, z >> 4, true);
            for (int dx = -radius; dx <= radius; dx++) for (int dz = -radius; dz <= radius; dz++)
                world.getBlockAt(x + dx, 64, z + dz).setType(Material.STONE);
        }
        /** The player's own break: Paper's event, then air, as MockBukkit performs it. */
        void breakNatively(PlayerMock miner, int x, int z) {
            tick.incrementAndGet();
            assertTrue(miner.breakBlock(world.getBlockAt(x, 64, z)));
        }
        /** Refused actions with {@code code}; the host also reports each as a failed graph call, not counted here. */
        long count(String code) {
            return diagnostics.stream().filter(message -> message.contains("execution.action-failed") && message.contains(code)).count();
        }
    }

    private static void run(Path directory, Map<String, JsonObject> programs, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("mining");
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
            var items = StatefulContentFixture.paperItems();
            var active = new ActiveContentRuntime(items, ContentRuntimeFixture.plan());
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
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                modules.provideCapability(ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(WorldBlockOperationsContract.CAPABILITY, blocks);
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { fail("No message action expected"); }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")));
                     var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
                         new BukkitContentRecipePlatform(items), StatefulContentFixture.inertMechanics()), runtime::replaceContent)) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "farming")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone()); activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    for (var graph : programs.values()) graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var registry = modules.runtimeMaterializers();
                    runtime.bindProgramHost(modules.findCapability(FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                    registry.register("content", new ContentRuntimeMaterializer(main, deployments, ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
                    var snapshot = ItemPublicationFixture.snapshot(coordinator, programs, "item-area-mining", 0);
                    registry.requireSupportFor(snapshot);
                    var prepared = new ArrayList<PreparedRuntimeModule>();
                    for (var adapter : registry.activationAdapters()) prepared.add(adapter.prepare(snapshot));
                    for (var part : prepared) part.apply();
                    for (var part : prepared) part.publish();
                    RuntimePublicationGate.publish(() -> { for (var part : prepared) part.finalizePublication(); });
                    for (var part : prepared) part.afterPublish();
                    var stage = new Stage(server, plugin, world, active, tick, diagnostics);
                    runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, stage.breaks::add);
                    Listener counter = new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) {
                            if (event.isCancelled()) return;
                            var block = event.getBlock();
                            stage.broken.merge(List.of(block.getX(), block.getY(), block.getZ()), 1, Integer::sum);
                        }
                    };
                    server.getPluginManager().registerEvents(counter, plugin);
                    try { scenario.run(stage); } finally { HandlerList.unregisterAll(counter); }
                }
            } finally { blocks.close(); }
        } finally { MockBukkit.unmock(); }
    }
}
