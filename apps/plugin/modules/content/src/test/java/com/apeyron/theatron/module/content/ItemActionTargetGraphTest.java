package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldModule;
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
import org.bukkit.Material;
import org.bukkit.entity.Zombie;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Native Item admission and real World mutation through coordinated verified-JAR publication. */
class ItemActionTargetGraphTest {
    @Test void capturedActionTargetSurvivesWaitWithoutRetargetingMissingLivingEntities(@TempDir Path directory) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = spy(new org.mockbukkit.mockbukkit.world.WorldMock(new org.bukkit.WorldCreator("action-targets")));
            server.addWorld(world);
            var lightning = new ArrayList<org.bukkit.Location>();
            var particles = new ArrayList<org.bukkit.Location>();
            // Observe only Paper's output boundary; real World capability still validates and dispatches.
            doAnswer(call -> { lightning.add(call.<org.bukkit.Location>getArgument(0).clone()); return null; })
                .when(world).strikeLightningEffect(any());
            doAnswer(call -> { particles.add(call.<org.bukkit.Location>getArgument(1).clone()); return null; })
                .when(world).spawnParticle(eq(org.bukkit.Particle.FLAME), any(org.bukkit.Location.class), eq(3));
            var plugin = MockBukkit.createMockPlugin();
            var tick = new AtomicInteger();
            var items = StatefulContentFixture.paperItems();
            var active = new ActiveContentRuntime(items, ContentRuntimeFixture.plan());
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                server.getPluginManager().registerEvents(runtime, plugin);
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY, occurrence -> {});
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { fail("No message action expected"); }
                });
                var main = new MainThread() {
                    @Override public void execute(Runnable task) { task.run(); }
                    @Override public Registration later(long delay, Runnable task) {
                        var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
                    }
                    @Override public Registration repeating(long delay, long period, Runnable task) {
                        var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
                    }
                };
                var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
                when(context.dataFolder()).thenReturn(directory.toFile());
                when(context.logger()).thenReturn(plugin.getLogger());
                when(context.mainThread()).thenReturn(main);
                when(context.capabilities().provide(any(), any())).thenAnswer(call ->
                    modules.provideCapability(call.getArgument(0), call.getArgument(1)));
                // World confirms damage from Paper's damage events, so its listeners are really registered.
                when(context.listeners().register(any())).thenAnswer(call -> {
                    org.bukkit.event.Listener listener = call.getArgument(0);
                    server.getPluginManager().registerEvents(listener, plugin);
                    return (Registration) () -> org.bukkit.event.HandlerList.unregisterAll(listener);
                });
                var worldModule = new WorldModule(); worldModule.onLoad(context); worldModule.onEnable();
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")));
                     var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
                         new BukkitContentRecipePlatform(items), StatefulContentFixture.inertMechanics()), runtime::replaceContent)) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "logic", "gameplay", "world")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone()); activation.join();
                    var graph = graph();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var registry = modules.runtimeMaterializers();
                    runtime.bindProgramHost(modules.findCapability(FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                    registry.register("content", new ContentRuntimeMaterializer(main, deployments, ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
                    var snapshot = ItemPublicationFixture.snapshot(coordinator, graph, "item-action-target", false, "unused", 0);
                    registry.requireSupportFor(snapshot);
                    var prepared = new ArrayList<PreparedRuntimeModule>();
                    for (var adapter : registry.activationAdapters()) prepared.add(adapter.prepare(snapshot));
                    for (var part : prepared) part.apply();
                    for (var part : prepared) part.publish();
                    RuntimePublicationGate.publish(() -> { for (var part : prepared) part.finalizePublication(); });
                    for (var part : prepared) part.afterPublish();
                    var observed = new ArrayList<ItemEventsContract.Occurrence>();
                    runtime.subscribe(ItemEventsContract.Kind.INTERACT,
                        new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), observed::add);
                    var projectileHits = new ArrayList<ItemEventsContract.Occurrence>();
                    runtime.subscribe(ItemEventsContract.Kind.PROJECTILE_HIT,
                        new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), projectileHits::add);
                    for (String scenario : List.of("living", "nonliving", "removed")) {
                        lightning.clear(); particles.clear();
                        var actor = spy(new PaperDamage.Player(server, "Launch-" + scenario));
                        server.addPlayer(actor);
                        var launched = new ArrayList<org.bukkit.entity.Arrow>();
                        // Mock only Paper's launch seam: MockBukkit does not spawn or set shooter here.
                        doAnswer(call -> {
                            var arrow = spy(world.spawn(actor.getEyeLocation(), org.bukkit.entity.Arrow.class));
                            doReturn(actor).when(arrow).getShooter();
                            call.<java.util.function.Consumer<org.bukkit.entity.Arrow>>getArgument(2).accept(arrow);
                            launched.add(arrow); return arrow;
                        }).when(actor).launchProjectile(eq(org.bukkit.entity.Arrow.class), isNull(), any());
                        actor.teleport(new org.bukkit.Location(world, 0, 64, 0, 90, 0));
                        actor.getInventory().setItemInMainHand(active.createItem("theatron:lightning_sword", 1));
                        var living = PaperDamage.zombie(server, world.getSpawnLocation());
                        org.bukkit.entity.Entity clicked = scenario.equals("nonliving")
                            ? world.dropItem(world.getSpawnLocation(), new ItemStack(Material.STONE)) : living;
                        clicked.teleport(new org.bukkit.Location(world, 12.25, 65.5, -7.125, 45, -30));
                        tick.incrementAndGet();
                        server.getPluginManager().callEvent(new PlayerInteractEntityEvent(actor, clicked, EquipmentSlot.HAND));
                        var occurrence = observed.getLast();
                        var captured = assertInstanceOf(ItemEventsContract.Entity.class, occurrence.target().orElseThrow());
                        assertEquals(clicked.getUniqueId(), captured.entityId());
                        assertEquals(!scenario.equals("nonliving"), captured.living());
                        server.getScheduler().performTicks(10);
                        assertEquals(20, actor.getHealth()); assertEquals(20, living.getHealth());
                        assertTrue(actor.getActivePotionEffects().isEmpty()); assertTrue(living.getActivePotionEffects().isEmpty());
                        assertTrue(launched.isEmpty());
                        assertTrue(lightning.isEmpty()); assertTrue(particles.isEmpty());
                        assertEquals(1, actor.getInventory().getItemInMainHand().getAmount());
                        actor.getInventory().setItemInMainHand(new ItemStack(Material.STONE, 2));
                        actor.getInventory().setItemInOffHand(new ItemStack(Material.PAPER, 2));
                        living.teleport(new org.bukkit.Location(world, 0, 67, 4));
                        if (scenario.equals("nonliving")) clicked.teleport(new org.bukkit.Location(world, 20, 80, 20));
                        if (scenario.equals("removed")) living.remove();
                        var bystander = world.spawn(world.getSpawnLocation(), Zombie.class);
                        server.getScheduler().performTicks(30);
                        assertEquals(scenario.equals("nonliving") ? 18.5 : 20, actor.getHealth(), scenario);
                        if (scenario.equals("removed")) assertFalse(living.isValid());
                        else assertEquals(scenario.equals("living") ? 18.5 : 20, living.getHealth(), scenario);
                        assertEquals(20, bystander.getHealth(), scenario);
                        assertTrue(bystander.getActivePotionEffects().isEmpty());
                        assertEquals(0, bystander.getVelocity().lengthSquared());
                        org.bukkit.entity.LivingEntity selected = scenario.equals("nonliving") ? actor : living;
                        if (!scenario.equals("removed")) {
                            var potion = selected.getPotionEffect(org.bukkit.potion.PotionEffectType.SPEED);
                            assertNotNull(potion); assertEquals(255, potion.getAmplifier()); assertTrue(potion.isAmbient());
                            assertTrue(potion.getDuration() > 1_727_900);
                            assertEquals(scenario.equals("nonliving") ? -5 : 0, selected.getVelocity().getX(), 1e-12);
                            assertEquals(scenario.equals("nonliving") ? 0 : 3, selected.getVelocity().getY(), 1e-12);
                            assertEquals(scenario.equals("nonliving") ? 0 : 4, selected.getVelocity().getZ(), 1e-12);
                        }
                        if (!scenario.equals("nonliving")) {
                            assertTrue(actor.getActivePotionEffects().isEmpty()); assertEquals(0, actor.getVelocity().lengthSquared());
                        }
                        assertEquals(2, actor.getInventory().getItemInMainHand().getAmount());
                        assertEquals(Material.STONE, actor.getInventory().getItemInMainHand().getType());
                        int customCount = java.util.Arrays.stream(actor.getInventory().getContents())
                            .filter(stack -> "theatron:lightning_sword".equals(active.itemKey(stack)))
                            .mapToInt(ItemStack::getAmount).sum();
                        assertEquals(scenario.equals("removed") ? 0 : 1, customCount, scenario);
                        assertEquals(scenario.equals("removed") ? Material.PAPER : Material.AIR,
                            actor.getInventory().getItemInOffHand().getType());
                        assertEquals(scenario.equals("removed") ? 2 : 0, java.util.Arrays.stream(actor.getInventory().getContents())
                            .filter(stack -> stack != null && stack.getType() == Material.PAPER && active.itemKey(stack) == null)
                            .mapToInt(ItemStack::getAmount).sum());
                        assertEquals(scenario.equals("removed") ? 0 : 1, launched.size());
                        var expectedLocations = scenario.equals("removed") ? List.<org.bukkit.Location>of()
                            : List.of(new org.bukkit.Location(world, 12.25, 65.5, -7.125, 45, -30));
                        assertEquals(expectedLocations, lightning, scenario);
                        assertEquals(expectedLocations, particles, scenario);
                        if (!launched.isEmpty()) {
                            var arrow = launched.getFirst();
                            assertEquals(-1.5, arrow.getVelocity().getX(), 1e-12);
                            assertEquals(0, arrow.getVelocity().getY(), 1e-12);
                            assertEquals(0, arrow.getVelocity().getZ(), 1e-12);
                            runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow, bystander));
                            assertEquals(actor.getUniqueId(), projectileHits.getLast().playerId());
                            assertEquals("theatron:lightning_sword", projectileHits.getLast().item().item().key());
                        }
                    }
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }

    private JsonObject graph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","wait","damage","potion","knockback","launch","giveCustom","takeCustom","giveVanilla","takeVanilla","lightning","particles"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"bindingId":"use"},"execution":[{"output":"out","node":"wait","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"wait","entryId":"theatron:gameplay.wait","configuration":{"seconds":1},"execution":[{"output":"out","node":"damage","input":"in"}],"inputs":[]},
              {"id":"amount","entryId":"theatron:logic.binary64","configuration":{"value":"1.5"},"execution":[],"inputs":[]},
              {"id":"damage","entryId":"theatron:world.damage-entity","configuration":{},"execution":[{"output":"out","node":"potion","input":"in"}],"inputs":[{"context":"theatron:world.entity","node":"click","output":"actionTarget"},{"context":"theatron:world.amount","node":"amount","output":"result"}]},
              {"id":"potion","entryId":"theatron:world.potion-entity","configuration":{"effect":"minecraft:speed","durationTicks":1728000,"amplifier":255},"execution":[{"output":"out","node":"knockback","input":"in"}],"inputs":[{"context":"theatron:world.entity","node":"click","output":"actionTarget"}]},
              {"id":"strength","entryId":"theatron:logic.binary64","configuration":{"value":"5.0"},"execution":[],"inputs":[]},
              {"id":"knockback","entryId":"theatron:world.knockback-entity","configuration":{},"execution":[{"output":"out","node":"launch","input":"in"}],"inputs":[{"context":"theatron:world.entity","node":"click","output":"actionTarget"},{"context":"theatron:world.strength","node":"strength","output":"result"}]},
              {"id":"launch","entryId":"theatron:item.launch-projectile","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"projectile":"minecraft:arrow"},"execution":[{"output":"out","node":"giveCustom","input":"in"}],"inputs":[{"context":"theatron:item.velocity","node":"amount","output":"result"}]},
              {"id":"giveCustom","entryId":"theatron:item.give-custom","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"amount":3},"execution":[{"output":"out","node":"takeCustom","input":"in"}],"inputs":[]},
              {"id":"takeCustom","entryId":"theatron:item.take-custom-available","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"amount":2},"execution":[{"output":"out","node":"giveVanilla","input":"in"}],"inputs":[]},
              {"id":"giveVanilla","entryId":"theatron:item.give-vanilla","configuration":{"material":"minecraft:paper","amount":4},"execution":[{"output":"out","node":"takeVanilla","input":"in"}],"inputs":[]},
              {"id":"takeVanilla","entryId":"theatron:item.take-vanilla-available","configuration":{"material":"minecraft:paper","amount":64},"execution":[{"output":"out","node":"lightning","input":"in"}],"inputs":[]},
              {"id":"lightning","entryId":"theatron:world.visual-lightning","configuration":{},"execution":[{"output":"out","node":"particles","input":"in"}],"inputs":[{"context":"theatron:world.location","node":"click","output":"actionLocation"}]},
              {"id":"particles","entryId":"theatron:world.particles","configuration":{"particle":"minecraft:flame","count":3},"execution":[],"inputs":[{"context":"theatron:world.location","node":"click","output":"actionLocation"}]}
            ]}
            """).getAsJsonObject();
    }
}
