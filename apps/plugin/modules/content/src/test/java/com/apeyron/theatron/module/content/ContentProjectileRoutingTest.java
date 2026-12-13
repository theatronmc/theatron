package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.flow.GameplayEventData;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.runtime.*;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import com.apeyron.theatron.module.flow.FlowModule;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Arrow;
import org.bukkit.event.HandlerList;
import org.bukkit.event.entity.ProjectileHitEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class ContentProjectileRoutingTest {
    @Test void routesCustomAndNativeBlockHitsOnceAndNeverFallsBackAfterContentReplacement(@TempDir Path root)
        throws Exception {
        withModules(root, fixture -> {
            var capabilities = fixture.capabilities();
            var contentMaterializer = fixture.contentMaterializer();
            var calls = fixture.calls();
            var calledGraphs = fixture.calledGraphs();
            var ingress = fixture.ingress();
            var player = MockBukkit.getMock().addPlayer();
            var items = capabilities.require(ContentProvider.CAPABILITY);
            var weapon = items.createItem("theatron:lightning_sword", 1);
            player.getInventory().setItemInMainHand(weapon);
            var typed = new ArrayList<ItemEventsContract.Occurrence>();
            capabilities.require(ItemEventsContract.CAPABILITY).subscribe(ItemEventsContract.Kind.PROJECTILE_HIT,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), typed::add);
            // Real entity/PDC; MockBukkit's shooter access is the only stubbed Paper behavior.
            var custom = spy(player.getWorld().spawn(player.getLocation(), Arrow.class));
            doReturn(player).when(custom).getShooter();
            MockBukkit.getMock().getPluginManager().callEvent(
                new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(player, weapon, custom));
            player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
            var block = player.getWorld().getBlockAt(8, 64, -3);
            block.setType(Material.STONE);
            MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(custom, null, block, BlockFace.UP));
            assertEquals(1, calls.size(), "Both registered adapters must produce one global invocation");
            assertEquals(1, ingress.size(), "Custom hit must enter through Content's Flow capability, not native fallback");
            assertEquals("content:items", ingress.getFirst().sourceCapability());
            assertEquals(Map.of("projectile", "minecraft:arrow", "blockKey", "minecraft:stone"), ingress.getFirst().values());
            assertEquals(player.getUniqueId(), calls.getFirst().getPlayerId());
            assertEquals(8.0, data(calls.getFirst()).getAsJsonObject("location").get("x").getAsDouble());
            assertEquals(64.0, data(calls.getFirst()).getAsJsonObject("location").get("y").getAsDouble());
            assertEquals(-3.0, data(calls.getFirst()).getAsJsonObject("location").get("z").getAsDouble());
            assertEquals("minecraft:stone", GameplayEventData.read(data(calls.getFirst()), "event.blockKey", "text"));
            assertEquals(1, typed.size());
            assertEquals("theatron:lightning_sword", typed.getFirst().item().item().key());

            var nativeArrow = spy(player.getWorld().spawn(player.getLocation(), Arrow.class));
            doReturn(player).when(nativeArrow).getShooter();
            MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(nativeArrow, null, block, BlockFace.UP));
            assertEquals(2, calls.size(), "Unmarked native projectile remains Flow-owned");
            assertEquals(1, ingress.size());
            assertEquals(8.5, data(calls.getLast()).getAsJsonObject("location").get("x").getAsDouble());

            var target = MockBukkit.getMock().addPlayer();
            target.teleport(new org.bukkit.Location(player.getWorld(), -2.25, 67.5, 9.75));
            var cancelledHit = new ProjectileHitEvent(custom, target, null, null);
            cancelledHit.setCancelled(true);
            MockBukkit.getMock().getPluginManager().callEvent(cancelledHit);
            assertEquals(2, calls.size(), "Cancelled hit must not reach either global adapter");
            assertEquals(1, ingress.size());
            assertEquals(1, typed.size(), "Cancelled hit is not a typed observation");

            var entityHit = new ProjectileHitEvent(custom, target, null, null);
            MockBukkit.getMock().getPluginManager().callEvent(entityHit);
            MockBukkit.getMock().getPluginManager().callEvent(entityHit);
            assertEquals(3, calls.size(), "Same native entity-hit event must invoke global Flow once");
            assertEquals(List.of("module:global/fixture", "module:global/fixture", "module:global/entity-fixture"), calledGraphs);
            assertEquals(2, ingress.size());
            var forwarded = ingress.getLast();
            assertEquals("content:items", forwarded.sourceCapability());
            assertEquals("projectile.hit-entity", forwarded.eventType());
            assertEquals(player.getUniqueId(), forwarded.playerUuid());
            assertEquals(Map.of("projectile", "minecraft:arrow", "entityType", "minecraft:player"), forwarded.values());
            assertEquals(new GameplayEventSink.Position(player.getWorld().getName(), -2.25, 67.5, 9.75, 0, 0),
                forwarded.location());
            assertEquals(player.getUniqueId(), calls.getLast().getPlayerId());
            var entityData = data(calls.getLast());
            assertEquals("minecraft:player", GameplayEventData.read(entityData, "event.entityType", "text"));
            assertEquals("minecraft:arrow", GameplayEventData.read(entityData, "event.projectile", "text"));
            assertEquals(-2.25, entityData.getAsJsonObject("location").get("x").getAsDouble());
            assertEquals(67.5, entityData.getAsJsonObject("location").get("y").getAsDouble());
            assertEquals(9.75, entityData.getAsJsonObject("location").get("z").getAsDouble());
            assertEquals(2, typed.size(), "Same native event must deliver one typed projectile hit");
            assertEquals(player.getUniqueId(), typed.getLast().playerId());
            assertEquals("theatron:lightning_sword", typed.getLast().item().item().key());
            var typedTarget = assertInstanceOf(ItemEventsContract.Entity.class, typed.getLast().target().orElseThrow());
            assertEquals(target.getUniqueId(), typedTarget.entityId());

            publish(contentMaterializer, ContentRuntimeFixture.context(), List.of());
            MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(custom, null, block, BlockFace.UP));
            assertEquals(3, calls.size(), "Retired custom launch must not fall through to native Flow");
            assertEquals(2, ingress.size());
            assertEquals(2, typed.size());
        });
    }

    @Test void retirementDuringGlobalInvocationStopsTypedContinuationAndLateFallback(@TempDir Path root) throws Exception {
        withModules(root, fixture -> {
            var items = fixture.capabilities().require(ContentProvider.CAPABILITY);
            var typed = new ArrayList<ItemEventsContract.Occurrence>();
            fixture.capabilities().require(ItemEventsContract.CAPABILITY).subscribe(ItemEventsContract.Kind.PROJECTILE_HIT,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), typed::add);
            var block = MockBukkit.getMock().addSimpleWorld("retirement").getBlockAt(4, 70, -2);
            block.setType(Material.STONE);
            for (boolean replacement : List.of(false, true)) {
                var player = MockBukkit.getMock().addPlayer();
                player.teleport(block.getLocation().add(0, 0, 3));
                var weapon = items.createItem("theatron:lightning_sword", 1);
                player.getInventory().setItemInMainHand(weapon);
                var projectile = spy(player.getWorld().spawn(player.getLocation(), Arrow.class));
                doReturn(player).when(projectile).getShooter();
                MockBukkit.getMock().getPluginManager().callEvent(
                    new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(player, weapon, projectile));
                fixture.duringInvocation().set(event -> {
                    assertEquals(player.getUniqueId(), event.getPlayerId());
                    if (replacement) {
                        assertDoesNotThrow(() -> publish(fixture.contentMaterializer(), ContentRuntimeFixture.context(), List.of()));
                    } else {
                        // Quit notification retires ownership even before Paper marks the player offline.
                        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerQuitEvent(
                            player, net.kyori.adventure.text.Component.empty()));
                    }
                });
                int before = fixture.calls().size();
                MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(projectile, null, block, BlockFace.UP));
                assertEquals(before + 1, fixture.calls().size(), "Accepted hit reaches Flow before retirement callback");
                assertEquals(before + 1, fixture.ingress().size());
                assertEquals("content:items", fixture.ingress().getLast().sourceCapability());
                assertEquals(player.getUniqueId(), fixture.ingress().getLast().playerUuid());
                assertTrue(typed.isEmpty(), "Reentrant retirement must prevent typed continuation");
                fixture.duringInvocation().set(event -> {});
                MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(projectile, null, block, BlockFace.UP));
                assertEquals(before + 1, fixture.calls().size(), "Retired marked projectile cannot fall through either adapter");
                assertEquals(before + 1, fixture.ingress().size());
                assertTrue(typed.isEmpty());
            }
        });
    }

    @Test void saturatedCustomLaunchStaysContentOwnedWithoutNativeFallback(@TempDir Path root) throws Exception {
        withModules(root, fixture -> {
            var player = MockBukkit.getMock().addPlayer();
            var weapon = fixture.capabilities().require(ContentProvider.CAPABILITY).createItem("theatron:lightning_sword", 1);
            player.getInventory().setItemInMainHand(weapon);
            var typed = new ArrayList<ItemEventsContract.Occurrence>();
            fixture.capabilities().require(ItemEventsContract.CAPABILITY).subscribe(ItemEventsContract.Kind.PROJECTILE_HIT,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), typed::add);
            // Exercise the documented 2048 attribution budget through public launch events.
            // Keep every entity strongly reachable: attribution uses weak projectile keys.
            var projectiles = new ArrayList<Arrow>(2049);
            for (int index = 0; index < 2049; index++) {
                var projectile = spy(player.getWorld().spawn(player.getLocation(), Arrow.class));
                doReturn(player).when(projectile).getShooter();
                projectiles.add(projectile);
                MockBukkit.getMock().getPluginManager().callEvent(
                    new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(player, weapon, projectile));
            }
            int before = player.getWorld().getEntities().size();
            assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.LIMIT,
                fixture.capabilities().require(com.apeyron.theatron.api.content.ItemProjectileContract.CAPABILITY).launch(
                    new com.apeyron.theatron.api.content.ItemProjectileContract.Request(player.getUniqueId(),
                        new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), "minecraft:arrow", 1))
                    .getCompletion().toCompletableFuture().join());
            assertEquals(before, player.getWorld().getEntities().size(), "Capacity refusal must precede spawning");
            var block = player.getWorld().getBlockAt(8, 64, -3);
            block.setType(Material.STONE);
            MockBukkit.getMock().getPluginManager().callEvent(
                new ProjectileHitEvent(projectiles.getFirst(), null, block, BlockFace.UP));
            assertEquals(1, fixture.calls().size());
            assertEquals(1, fixture.ingress().size());
            assertEquals("content:items", fixture.ingress().getFirst().sourceCapability());
            assertEquals(player.getUniqueId(), fixture.ingress().getFirst().playerUuid());
            assertEquals(Map.of("projectile", "minecraft:arrow", "blockKey", "minecraft:stone"),
                fixture.ingress().getFirst().values());
            assertEquals(1, typed.size());
            assertEquals("theatron:lightning_sword", typed.getFirst().item().item().key());

            MockBukkit.getMock().getPluginManager().callEvent(
                new ProjectileHitEvent(projectiles.getLast(), null, block, BlockFace.UP));
            assertEquals(1, fixture.calls().size(), "Known-custom overflow must not fall through to native Flow");
            assertEquals(1, fixture.ingress().size(), "Overflow has no retained attribution to forward");
            assertEquals(1, typed.size());

            var nativeArrow = spy(player.getWorld().spawn(player.getLocation(), Arrow.class));
            doReturn(player).when(nativeArrow).getShooter();
            MockBukkit.getMock().getPluginManager().callEvent(new ProjectileHitEvent(nativeArrow, null, block, BlockFace.UP));
            assertEquals(2, fixture.calls().size(), "Native Flow adapter remains active at Content saturation");
            assertEquals(player.getUniqueId(), fixture.calls().getLast().getPlayerId());
            assertEquals(8.5, data(fixture.calls().getLast()).getAsJsonObject("location").get("x").getAsDouble());
            assertEquals(1, fixture.ingress().size());
            assertEquals(1, typed.size());
            java.lang.ref.Reference.reachabilityFence(projectiles);
        });
    }

    @FunctionalInterface private interface Scenario { void run(Fixture fixture) throws Exception; }
    private record Fixture(CapabilityRegistry capabilities, RuntimeMaterializer contentMaterializer,
                           List<EventOccurrence> calls, List<String> calledGraphs,
                           List<GameplayEventSink.Occurrence> ingress,
                           java.util.concurrent.atomic.AtomicReference<Consumer<EventOccurrence>> duringInvocation) {}

    private static void withModules(Path root, Scenario scenario) throws Exception {
        MockBukkit.mock();
        FlowModule flow = new FlowModule();
        ContentModule content = new ContentModule(StatefulContentFixture.items());
        try {
            var duringInvocation = new java.util.concurrent.atomic.AtomicReference<Consumer<EventOccurrence>>(event -> {});
            var calls = new ArrayList<EventOccurrence>();
            var calledGraphs = new ArrayList<String>();
            var ingress = new ArrayList<GameplayEventSink.Occurrence>();
            var providers = new HashMap<String, Object>();
            var materializers = new ArrayList<RuntimeMaterializer>();
            providers.put(FlowInvocationContract.CAPABILITY.id(), (FlowInvocationContract) (graph, eventRoot, event, journal) -> {
                calledGraphs.add(graph);
                calls.add(event);
                duringInvocation.get().accept(event);
                return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            });
            var regions = mock(RuntimeRegionRuntime.class);
            when(regions.onMembership(any())).thenReturn(() -> {});
            providers.put(RuntimeRegionRuntime.CAPABILITY.id(), regions);
            CapabilityRegistry capabilities = new CapabilityRegistry() {
                @Override public <T> Registration provide(Capability<T> key, T value) {
                    Object published = value;
                    if (key.equals(GameplayEventSink.CAPABILITY)) {
                        GameplayEventSink delegate = (GameplayEventSink) value;
                        published = new GameplayEventSink() {
                            @Override public void emit(Occurrence occurrence) {
                                ingress.add(occurrence);
                                delegate.emit(occurrence);
                            }
                            @Override public Registration register(String module, String type) {
                                return delegate.register(module, type);
                            }
                        };
                    }
                    providers.put(key.id(), published);
                    return () -> providers.remove(key.id());
                }
                @Override public <T> Optional<T> find(Capability<T> key) {
                    return Optional.ofNullable(key.type().cast(providers.get(key.id())));
                }
                @Override public <T> Registration watch(Capability<T> key, Consumer<T> available, Runnable unavailable) {
                    find(key).ifPresent(available);
                    return () -> {};
                }
                @Override public Set<String> availableIds() { return Set.copyOf(providers.keySet()); }
            };
            flow.onLoad(context("flow", root, capabilities, materializers));
            flow.onEnable();
            content.onLoad(context("content", root, capabilities, materializers));
            content.onEnable();
            var contentMaterializer = materializer(materializers, "theatron:content.item");
            var fixture = ContentRuntimeFixture.json();
            for (String field : List.of("mechanics", "recipes", "capabilities"))
                fixture.getAsJsonObject("body").add(field, new JsonArray());
            publish(contentMaterializer, ContentRuntimeFixture.context(), List.of(ContentRuntimeFixture.resource(fixture)));
            var graph = new RuntimeResourceView("module:global/fixture", "theatron:flow.graph", 1,
                JsonParser.parseString("{\"compiled\":{\"nodes\":[{\"id\":\"called\",\"entryId\":\"theatron:gameplay.global-called\"}]}}").getAsJsonObject(), List.of(), List.of());
            var entityGraph = new RuntimeResourceView("module:global/entity-fixture", "theatron:flow.graph", 1,
                graph.body().deepCopy(), List.of(), List.of());
            var book = new RuntimeResourceView("direct:component/server:flow-book", "theatron:flow.book", 3,
                JsonParser.parseString("""
                    {"triggers":[{"id":"event","nodeType":"event.projectile-hit-block",
                      "config":{"eventType":"projectile.hit-block","blockKey":"minecraft:stone"},
                      "ownerKey":"flow-page:page","ownerLabel":"Page",
                      "program":{"key":"module:global/fixture","root":"called"},
                      "rewards":{},"writes":{},"durableNodes":[]},
                      {"id":"entity-event","nodeType":"event.projectile-hit-entity",
                      "config":{"eventType":"projectile.hit-entity","entityType":"minecraft:player"},
                      "ownerKey":"flow-page:page","ownerLabel":"Page",
                      "program":{"key":"module:global/entity-fixture","root":"called"},
                      "rewards":{},"writes":{},"durableNodes":[]}]}
                    """).getAsJsonObject(), List.of(), List.of());
            publish(materializer(materializers, "theatron:flow.book"), RuntimeMaterializationContext.local()
                .withResources((kind, key) -> List.of(graph, entityGraph).stream()
                    .filter(resource -> kind.equals(resource.kind()) && key.equals(resource.key())).findFirst()), List.of(book));

            scenario.run(new Fixture(capabilities, contentMaterializer, calls, calledGraphs, ingress, duringInvocation));
        } finally {
            try { content.onDisable(); } finally {
                try { flow.onDisable(); } finally { MockBukkit.unmock(); }
            }
        }
    }

    private static JsonObject data(EventOccurrence event) {
        return ((EntryValue.StructuredValue) event.getValues().get("theatron:gameplay.event")).getValue().getAsJsonObject();
    }

    private static RuntimeMaterializer materializer(List<RuntimeMaterializer> values, String kind) {
        return values.stream().filter(value -> value.descriptor().resources().stream()
            .anyMatch(resource -> resource.kind().equals(kind))).findFirst().orElseThrow();
    }

    private static void publish(RuntimeMaterializer materializer, RuntimeMaterializationContext context,
                                List<RuntimeResourceView> resources) throws Exception {
        var prepared = materializer.prepare(context, resources);
        prepared.apply(); prepared.publish(); prepared.awaitDurability();
        prepared.finalizePublication(); prepared.afterPublish();
    }

    private static ModuleContext context(String id, Path root, CapabilityRegistry capabilities,
                                         List<RuntimeMaterializer> materializers) throws Exception {
        var directory = Files.createDirectories(root.resolve(id)).toFile();
        MainThread main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long ticks, Runnable task) { return () -> {}; }
            @Override public Registration repeating(long delay, long period, Runnable task) { return () -> {}; }
        };
        return (ModuleContext) Proxy.newProxyInstance(ContentProjectileRoutingTest.class.getClassLoader(),
            new Class<?>[]{ModuleContext.class}, (proxy, method, args) -> switch (method.getName()) {
                case "moduleId" -> id;
                case "dataFolder" -> directory;
                case "logger" -> Logger.getLogger("projectile-routing");
                case "capabilities" -> capabilities;
                case "modules" -> new ModuleRegistry() {
                    @Override public boolean isEnabled(String moduleId) { return false; }
                    @Override public Optional<String> version(String moduleId) { return Optional.empty(); }
                    @Override public Set<String> enabledIds() { return Set.of(); }
                };
                case "mainThread" -> main;
                case "async", "durableAsync" -> (AsyncExecutor) Runnable::run;
                case "listeners" -> (ListenerRegistry) listener -> {
                    MockBukkit.getMock().getPluginManager().registerEvents(listener, MockBukkit.createMockPlugin());
                    return () -> HandlerList.unregisterAll(listener);
                };
                case "runtimeMaterializers" -> (RuntimeMaterializerRegistry) value -> {
                    materializers.add(value); return () -> materializers.remove(value);
                };
                case "commands" -> new CommandRegistry() {
                    @Override public Registration contribute(com.mojang.brigadier.builder.LiteralArgumentBuilder<
                        io.papermc.paper.command.brigadier.CommandSourceStack> node) {
                        return () -> {};
                    }
                    @Override public boolean availableImmediately() { return true; }
                };
                case "frames" -> (FrameRegistry) (type, handler) -> () -> {};
                case "send" -> null;
                default -> throw new AssertionError("Unexpected module boundary: " + method.getName());
            });
    }
}
