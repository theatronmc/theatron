package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemExperienceContract;
import com.apeyron.theatron.api.content.ItemExplosiveContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerHealingContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import com.apeyron.theatron.api.world.WorldExplosionContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldModule;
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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Fireball;
import org.bukkit.entity.LargeFireball;
import org.bukkit.entity.Projectile;
import org.bukkit.entity.WitherSkull;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.ExplosionPrimeEvent;
import org.bukkit.event.entity.ProjectileHitEvent;
import org.bukkit.event.entity.ProjectileLaunchEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.LargeFireballMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.entity.WitherSkullMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * The recommended projectile program through verified JARs, the real coordinator, Content's charges,
 * cooldowns and launch, and World's impact: interact, admitted use, then while the cooldown is ready,
 * launch (which pays its own charges; there is no spend node), set the cooldown and continue. MockBukkit
 * launches nothing and simulates no flight, so the player's launch is stubbed to spawn a real mock
 * projectile, run Content's callback and raise Paper's launch event, and each landing is Paper's hit event
 * raised by the test. Casters stand at (0.5, 64, 0.5) facing +Z.
 */
final class ItemExplosiveGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String COOLDOWN = "theatron:fire";
    private static final String ABILITY = "theatron:combat.projectile";
    private static final NamespacedKey CHARGES = NamespacedKey.fromString("theatron:item_charges");
    private static final NamespacedKey EXPLOSIVE = NamespacedKey.fromString("theatron:item_explosive");

    @Test void flightSurvivesClosedPublishedCallButNotPublicationReplacement(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            stage.published.assertCallsClosed();
            var projectile = stage.launched.getFirst();
            stage.server.getScheduler().performTicks(5);
            assertTrue(projectile.isValid(), "Closed call does not remove its in-flight projectile");
            assertEquals(1, stage.runtime.activeExplosives());
            stage.published.retire();
            stage.server.getScheduler().performTicks(5);
            assertFalse(projectile.isValid(), "Publication replacement removes its projectile without impact");
            assertEquals(0, stage.runtime.activeExplosives());
            assertTrue(stage.damage.isEmpty());
        });
    }

    @Test void aUseLaunchesFromThePlayerPaysOnceAfterTheLaunchAndItsImpactIsConfirmedAndCredited(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            assertEquals(List.of("fired"), stage.messages);
            assertEquals(2, stage.charges(caster), "one charge, paid by the launch itself: the program has no spend node");
            assertTrue(stage.cooling(caster));
            var fireball = (Fireball) stage.launched.getFirst();
            assertInstanceOf(LargeFireball.class, fireball);
            assertEquals(caster, fireball.getShooter(), "the player is the shooter");
            assertTrue(fireball.getPersistentDataContainer().has(EXPLOSIVE));
            assertEquals(0, fireball.getYield()); assertFalse(fireball.isIncendiary());
            assertEquals(0, fireball.getVelocity().getX(), 1e-9); assertEquals(1.5, fireball.getVelocity().getZ(), 1e-9);
            // Paper would drift it towards its own terminal speed; the hold puts it back at 1.5 along its heading.
            fireball.setVelocity(new Vector(0.3, 0, 0.4));
            stage.server.getScheduler().performTicks(1);
            assertEquals(0.9, fireball.getVelocity().getX(), 1e-9); assertEquals(1.2, fireball.getVelocity().getZ(), 1e-9);
            // While cooling down nothing launches and nothing is spent.
            stage.use(caster, true);
            assertEquals(1, stage.launched.size()); assertEquals(2, stage.charges(caster));

            // It lands on a zombie with two more around: the impact, then the blast, all credited to the player and this Item.
            var struck = stage.zombie(0.5, 8.5, 100); var dying = stage.zombie(1.5, 8.5, 3); var edge = stage.zombie(0.5, 10.5, 100);
            caster.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
            stage.land(fireball, struck);
            assertEquals(100 - 6 - 15, struck.getHealth(), 1e-9, "6 on impact, then power 1's blast at its centre");
            assertTrue(dying.isDead(), "6.25 from one block away");
            assertEquals(99, edge.getHealth(), 1e-9, "vanilla's floor of 1 at the edge of the blast");
            assertTrue(stage.damage.stream().allMatch(event -> event.getDamager().getUniqueId().equals(caster.getUniqueId())));
            var frames = stage.frames.stream().map(Optional::orElseThrow).toList();
            assertTrue(frames.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of(ABILITY))), frames.toString());
            // The hand holds stone, yet every hit and the kill are this Item's, generated one level below the click.
            assertEquals(Set.of(struck.getUniqueId(), dying.getUniqueId(), edge.getUniqueId()), stage.targets(stage.hits));
            assertEquals(Set.of(dying.getUniqueId()), stage.targets(stage.kills));
            var projectileHit = stage.projectileHits.getFirst();
            for (var occurrence : List.of(projectileHit, stage.hits.getFirst(), stage.kills.getFirst())) {
                assertEquals(ITEM, occurrence.item().item()); assertEquals(caster.getUniqueId(), occurrence.playerId());
                var causation = occurrence.causation().orElseThrow();
                assertEquals(1, causation.depth()); assertEquals(Optional.of(ABILITY), causation.ability());
                assertEquals(Optional.of(ITEM), causation.item());
            }
            assertEquals(1, stage.causes().size(), "the hit, the damage and the kill share one chain");
            assertEquals(0, stage.runtime.activeExplosives(), "the flight ended with its landing");
            // Paper's own hit and explosion for this projectile are cancelled, whatever raises them.
            var vanillaHit = new EntityDamageByEntityEvent(fireball, edge, EntityDamageEvent.DamageCause.PROJECTILE, 6);
            stage.server.getPluginManager().callEvent(vanillaHit);
            assertTrue(vanillaHit.isCancelled());
            var prime = new ExplosionPrimeEvent(fireball);
            stage.server.getPluginManager().callEvent(prime);
            assertTrue(prime.isCancelled());
            assertTrue(stage.breaks.isEmpty(), "terrain was off");
        });
    }

    @Test void aRefusedLaunchSpendsNothingAndALaunchThatMissesIsNotRefunded(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            // Too few charges: nothing launches, nothing is spent, no cooldown.
            var empty = stage.caster(0, 0);
            stage.use(empty, true);
            assertTrue(stage.launched.isEmpty()); assertEquals(0, stage.charges(empty)); assertFalse(stage.cooling(empty));
            assertTrue(stage.messages.isEmpty());
            assertEquals(1, stage.count("combat.projectile-insufficient-resource"), stage.diagnostics.toString());
            // The server refuses the launch, as a protection plugin cancelling it would: nothing is spent either.
            var refused = stage.caster(3, 0);
            stage.refuseLaunch = true;
            stage.use(refused, true);
            stage.refuseLaunch = false;
            assertEquals(1, stage.launched.size()); assertFalse(stage.launched.getFirst().isValid());
            assertEquals(3, stage.charges(refused)); assertFalse(stage.cooling(refused));
            assertEquals(1, stage.count("combat.projectile-cancelled"), stage.diagnostics.toString());
            // A cancelled interaction is never observed, so nothing after it runs.
            stage.use(refused, false);
            assertEquals(1, stage.launched.size()); assertEquals(3, stage.charges(refused));
            // A launch that lands on nothing living has paid and is not refunded.
            stage.use(refused, true);
            assertEquals(2, stage.charges(refused));
            stage.landOn(stage.launched.getLast(), 0, 63, 14);
            assertEquals(2, stage.charges(refused)); assertTrue(stage.damage.isEmpty());
            assertEquals(1, stage.projectileHits.size());
            assertEquals(List.of("fired"), stage.messages);
        });
    }

    @Test void aLaunchListenerThatChangesTheStackLeavesNothingFlyingAndNothingPaid(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            // A plugin's launch listener moves the can out of the hand after Content checked it and before it pays.
            Listener mover = new Listener() {
                @EventHandler public void move(ProjectileLaunchEvent event) {
                    if (!(event.getEntity().getShooter() instanceof org.bukkit.entity.Player player)) return;
                    player.getInventory().setItem(5, player.getInventory().getItemInMainHand());
                    player.getInventory().setItemInMainHand(null);
                }
            };
            stage.server.getPluginManager().registerEvents(mover, stage.plugin);
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            HandlerList.unregisterAll(mover);
            var projectile = stage.launched.getFirst();
            assertFalse(projectile.isValid(), "the unpaid projectile was removed before anything reported it");
            assertEquals(0, stage.runtime.activeExplosives());
            assertEquals(3, stage.charges(caster.getInventory().getItem(5)), "nothing was paid");
            assertFalse(stage.cooling(caster)); assertTrue(stage.messages.isEmpty(), "nothing after the launch ran");
            assertEquals(1, stage.count("combat.projectile-stale"), stage.diagnostics.toString());
            // Its attribution went with it: a late landing does nothing.
            var target = stage.zombie(0.5, 8.5, 100);
            stage.land(projectile, target);
            assertEquals(100, target.getHealth(), 1e-9); assertTrue(stage.damage.isEmpty()); assertTrue(stage.projectileHits.isEmpty());
        });
    }

    @Test void theLaunchPaysThroughTheChargeExhaustionPolicy(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", 1, ContentPlan.ChargeExhaustion.CONSUME, stage -> {
            // The last charge of a consuming can uses it up, as a spend would; the projectile it paid for flies.
            var caster = stage.caster(1, 0);
            stage.use(caster, true);
            assertEquals(List.of("fired"), stage.messages);
            assertTrue(caster.getInventory().getItemInMainHand().getType().isAir(), "the last charge consumed the stack");
            assertTrue(stage.launched.getFirst().isValid()); assertEquals(1, stage.runtime.activeExplosives());
            assertTrue(stage.diagnostics.stream().noneMatch(message -> message.contains("execution.action-failed")), stage.diagnostics.toString());
        });
    }

    @Test void chargesZeroLaunchesForFree(@TempDir Path directory) throws Exception {
        run(directory, "wither-skull", "1", "none", 0, ContentPlan.ChargeExhaustion.INERT, stage -> {
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            assertEquals(List.of("fired"), stage.messages);
            assertEquals(3, stage.charges(caster), "nothing is spent"); assertTrue(stage.launched.getFirst().isValid());
            // An empty can launches too when the ability costs nothing.
            var empty = stage.caster(0, 0);
            stage.use(empty, true);
            assertEquals(2, stage.launched.size()); assertEquals(0, stage.charges(empty));
            assertEquals(List.of("fired", "fired"), stage.messages);
        });
    }

    @Test void protectedTerrainBreaksWhatEachBreakEventAllowsAndCreditsTheItem(@TempDir Path directory) throws Exception {
        run(directory, "charged-wither-skull", "2", "protected", stage -> {
            for (int x = -3; x <= 3; x++) for (int y = 60; y <= 63; y++) for (int z = 5; z <= 11; z++)
                stage.world.getBlockAt(x, y, z).setType(Material.DIRT);
            stage.world.getBlockAt(0, 62, 8).setType(Material.OBSIDIAN);
            stage.world.getBlockAt(1, 63, 8).setType(Material.BEDROCK);
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            assertEquals(2, stage.charges(caster));
            var skull = (WitherSkull) stage.launched.getFirst();
            assertTrue(skull.isCharged()); assertEquals(caster, skull.getShooter());
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void protect(BlockBreakEvent event) {
                    var block = event.getBlock();
                    if (block.getX() == 0 && block.getY() == 63 && block.getZ() == 8) event.setCancelled(true);
                }
            };
            stage.server.getPluginManager().registerEvents(protection, stage.plugin);
            caster.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
            stage.landOn(skull, 0, 63, 8);
            assertTrue(stage.breaks.isEmpty(), "the first block waits for the next tick");
            stage.server.getScheduler().performTicks(20);
            HandlerList.unregisterAll(protection);
            assertEquals(Material.DIRT, stage.world.getBlockAt(0, 63, 8).getType(), "refused through its own break event");
            assertEquals(Material.AIR, stage.world.getBlockAt(0, 62, 8).getType(), "a charged skull breaks obsidian");
            assertEquals(Material.BEDROCK, stage.world.getBlockAt(1, 63, 8).getType());
            var allowed = stage.breaks.stream().filter(event -> !event.isCancelled()).count();
            assertTrue(allowed > 0);
            assertTrue(stage.breaks.stream().allMatch(event -> event.getPlayer().equals(caster)));
            // The hand holds stone; every block the skull broke is this Item's BREAK, generated by the projectile.
            assertEquals(allowed, stage.blockBreaks.size());
            assertTrue(stage.blockBreaks.stream().allMatch(occurrence -> occurrence.item().item().equals(ITEM)
                && occurrence.causation().orElseThrow().depth() == 1
                && occurrence.causation().orElseThrow().ability().equals(Optional.of(ABILITY))), stage.blockBreaks.toString());
        });
    }

    @Test void logoutPublicationProviderLossAndTheFlightLimitRemoveWhatIsInFlight(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            // Logout removes the projectile unexploded, and a late landing does nothing.
            var leaving = stage.caster(3, 0);
            stage.use(leaving, true);
            var first = stage.launched.getLast();
            var target = stage.zombie(0.5, 8.5, 100);
            leaving.disconnect();
            assertFalse(first.isValid()); assertEquals(0, stage.runtime.activeExplosives());
            stage.land(first, target);
            assertEquals(100, target.getHealth(), 1e-9); assertTrue(stage.damage.isEmpty());
            // Publication retires the generation that launched it. Each step has a fresh caster: cooldowns are wall-clock.
            var publishing = stage.caster(3, 0);
            stage.use(publishing, true);
            var second = stage.launched.getLast();
            stage.runtime.replaceContent(stage.active.snapshot());
            stage.runtime.afterPublication();
            assertFalse(second.isValid()); assertEquals(0, stage.runtime.activeExplosives());
            // Losing World's explosions removes everything in flight, and nothing launches without them.
            stage.use(stage.caster(3, 0), true);
            var third = stage.launched.getLast();
            assertTrue(third.isValid());
            stage.runtime.bindWorldExplosions(null, stage.main);
            assertFalse(third.isValid());
            int launched = stage.launched.size();
            var unarmed = stage.caster(3, 0);
            stage.use(unarmed, true);
            assertEquals(launched, stage.launched.size()); assertEquals(3, stage.charges(unarmed));
            assertEquals(1, stage.count("combat.projectile-failed"), stage.diagnostics.toString());
            stage.runtime.bindWorldExplosions(stage.explosions, stage.main);
            // Past the flight limit a projectile is removed unexploded.
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            var fourth = stage.launched.getLast();
            stage.server.getScheduler().performTicks(ItemExplosiveContract.MAX_FLIGHT_TICKS - 20);
            assertTrue(fourth.isValid());
            stage.server.getScheduler().performTicks(20);
            assertFalse(fourth.isValid());
            // Launched from depth 4 its impact would be depth 5: refused before anything spawns.
            var source = stage.interactions.getLast().sourceId().orElseThrow();
            var deepest = AbilityCausation.root(ITEM, Optional.empty()).generate("theatron:test.one").flatMap(frame -> frame.generate("theatron:test.two"))
                .flatMap(frame -> frame.generate("theatron:test.three")).flatMap(frame -> frame.generate("theatron:test.four")).orElseThrow();
            launched = stage.launched.size();
            var denied = AbilityCausation.within(deepest, () -> stage.runtime.launch(new ItemExplosiveContract.Launch(caster.getUniqueId(), ITEM, source,
                ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ABILITY)).getCompletion().toCompletableFuture().getNow(null));
            assertEquals(AbilityOutcome.DENIED, denied.outcome()); assertEquals(launched, stage.launched.size());
            // The same source, once its stack has left the hand, is stale.
            caster.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
            var stale = stage.runtime.launch(new ItemExplosiveContract.Launch(caster.getUniqueId(), ITEM, source, ExplosiveProjectile.FIREBALL,
                1, 1, false, 0, ABILITY)).getCompletion().toCompletableFuture().getNow(null);
            assertEquals(AbilityOutcome.STALE, stale.outcome()); assertEquals(launched, stage.launched.size());
        });
    }

    @Test void flightsOutliveTheirProgramButEndWithNoEffectOnceTheirExtensionIsRetired(@TempDir Path directory) throws Exception {
        run(directory, "fireball", "1", "none", stage -> {
            stage.use(stage.caster(3, 0), true);
            stage.use(stage.caster(3, 0, true), true);
            assertEquals(List.of("fired", "fired"), stage.messages, "both programs ran to their end");
            var held = stage.launched.get(0); var landing = stage.launched.get(1);
            held.setVelocity(new Vector(0, 0, 0.4));
            stage.server.getScheduler().performTicks(1);
            assertEquals(1.5, held.getVelocity().getZ(), 1e-9, "a flight is held after the program that launched it finished");
            assertEquals(2, stage.runtime.activeExplosives());
            // Another module the Extension pins goes away, so the host retires the generation that launched both.
            stage.healing.close();
            var target = stage.zombie(0.5, 8.5, 100);
            // One lands before the next hold: nothing happens.
            stage.land(landing, target);
            assertEquals(100, target.getHealth(), 1e-9); assertTrue(stage.damage.isEmpty());
            // The next hold removes the other unexploded, and its late landing does nothing either.
            stage.server.getScheduler().performTicks(1);
            assertFalse(held.isValid()); assertEquals(0, stage.runtime.activeExplosives());
            stage.land(held, target);
            assertEquals(100, target.getHealth(), 1e-9); assertTrue(stage.damage.isEmpty()); assertTrue(stage.breaks.isEmpty());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("generation.module-lost")), stage.diagnostics.toString());
        });
    }

    /** The launch pays its own charges: nothing between it and the cooldown spends anything. */
    private static JsonObject graph(String kind, String power, String terrain, int charges) {
        String item = "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}";
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","gate","fire","cooldown","message"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"fire"},"execution":[{"output":"out","node":"gate","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"ready","entryId":"theatron:item.cooldown-ready","configuration":{"item":ITEM,"name":"COOLDOWN"},"execution":[],"inputs":[]},
              {"id":"gate","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"fire","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"ready","output":"result"}]},
              {"id":"fire","entryId":"theatron:combat.projectile","configuration":{"item":ITEM,"kind":"KIND","speed":"1.5","power":"POWER","terrain":"TERRAIN","charges":CHARGES},"execution":[{"output":"out","node":"cooldown","input":"in"}],"inputs":[{"context":"theatron:combat.details","node":"click","output":"details"}]},
              {"id":"cooldown","entryId":"theatron:item.set-cooldown","configuration":{"item":ITEM,"name":"COOLDOWN","ticks":40},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"fired"},"execution":[],"inputs":[]}
            ]}
            """.replace("ITEM", item).replace("COOLDOWN", COOLDOWN).replace("KIND", kind).replace("POWER", power)
            .replace("TERRAIN", terrain).replace("CHARGES", Integer.toString(charges))).getAsJsonObject();
    }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        PublishedItemPrograms published;
        final ServerMock server; final org.bukkit.plugin.Plugin plugin; final ItemConeGraphTest.ConeWorld world;
        final ActiveContentRuntime active; final ItemExtensionRuntime runtime; final AtomicInteger tick; final MainThread main;
        final WorldExplosionContract explosions;
        final List<String> messages; final List<String> diagnostics;
        final List<Projectile> launched = new ArrayList<>();
        final List<EntityDamageByEntityEvent> damage = new ArrayList<>();
        final List<Optional<AbilityCausation>> frames = new ArrayList<>();
        final List<BlockBreakEvent> breaks = new ArrayList<>();
        final List<ItemEventsContract.Occurrence> interactions = new ArrayList<>(), hits = new ArrayList<>(), kills = new ArrayList<>(),
            projectileHits = new ArrayList<>(), blockBreaks = new ArrayList<>();
        boolean refuseLaunch;
        /** The healing capability combat pins; closing it retires the Extension generation. */
        Registration healing;
        private int casters;
        private PlayerMock current;
        Stage(ServerMock server, org.bukkit.plugin.Plugin plugin, ItemConeGraphTest.ConeWorld world, ActiveContentRuntime active,
              ItemExtensionRuntime runtime, AtomicInteger tick, MainThread main, WorldExplosionContract explosions,
              List<String> messages, List<String> diagnostics) {
            this.server = server; this.plugin = plugin; this.world = world; this.active = active; this.runtime = runtime;
            this.tick = tick; this.main = main; this.explosions = explosions; this.messages = messages; this.diagnostics = diagnostics;
        }
        /**
         * A fresh caster holding the Item with {@code charges}; the previous one leaves. Its launch spawns a
         * registered mock projectile at its eye and runs Content's callback, as Paper does before adding it.
         */
        PlayerMock caster(int charges, float yaw) { return caster(charges, yaw, false); }
        /** As above; {@code keepPrevious} leaves the previous caster, and what it launched, in place. */
        PlayerMock caster(int charges, float yaw, boolean keepPrevious) {
            if (!keepPrevious && current != null && current.isOnline()) current.disconnect();
            var player = spy(new PlayerMock(server, "Caster" + (++casters)));
            server.addPlayer(player);
            player.teleport(new Location(world, 0.5, 64, 0.5, yaw, 0));
            var stack = active.createItem(KEY, 1);
            var meta = stack.getItemMeta();
            meta.getPersistentDataContainer().set(CHARGES, PersistentDataType.INTEGER, charges);
            stack.setItemMeta(meta);
            player.getInventory().setItemInMainHand(stack);
            doAnswer(call -> {
                Class<?> type = call.getArgument(0);
                var projectile = type == WitherSkull.class ? new WitherSkullMock(server, UUID.randomUUID())
                    : new LargeFireballMock(server, UUID.randomUUID());
                projectile.setLocation(player.getEyeLocation());
                server.registerEntity(projectile);
                call.<Consumer<Projectile>>getArgument(2).accept(projectile);
                launched.add(projectile);
                // Paper raises its launch event after the callback, before the launch returns.
                var launch = new ProjectileLaunchEvent(projectile);
                server.getPluginManager().callEvent(launch);
                if (refuseLaunch || launch.isCancelled()) projectile.remove();
                return projectile;
            }).when(player).launchProjectile(any(), isNull(), any());
            current = player;
            return player;
        }
        PaperDamage.Zombie zombie(double x, double z, double health) {
            var zombie = PaperDamage.zombie(server, new Location(world, x, 64, z));
            zombie.setMaxHealth(health); zombie.setHealth(health);
            return zombie;
        }
        void use(PlayerMock player, boolean allowed) {
            tick.incrementAndGet();
            var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInMainHand(),
                null, BlockFace.SELF, EquipmentSlot.HAND);
            event.setUseItemInHand(allowed ? Event.Result.ALLOW : Event.Result.DENY);
            server.getPluginManager().callEvent(event);
            server.getScheduler().performTicks(10);
        }
        /** Paper moves the projectile onto what it hit and raises its hit event there. */
        void land(Projectile projectile, org.bukkit.entity.Entity struck) {
            projectile.teleport(struck.getLocation());
            server.getPluginManager().callEvent(new ProjectileHitEvent(projectile, struck, null, null));
        }
        void landOn(Projectile projectile, int x, int y, int z) {
            projectile.teleport(new Location(world, x + 0.5, y + 1, z + 0.5));
            server.getPluginManager().callEvent(new ProjectileHitEvent(projectile, null, world.getBlockAt(x, y, z), BlockFace.UP));
        }
        int charges(PlayerMock player) { return charges(player.getInventory().getItemInMainHand()); }
        int charges(ItemStack stack) {
            return stack.getItemMeta().getPersistentDataContainer().get(CHARGES, PersistentDataType.INTEGER);
        }
        boolean cooling(PlayerMock player) { return !runtime.cooldownReady(new ItemCooldownKey(player.getUniqueId(), ITEM, COOLDOWN)); }
        Set<UUID> targets(List<ItemEventsContract.Occurrence> occurrences) {
            return occurrences.stream().map(occurrence -> ((ItemEventsContract.Entity) occurrence.target().orElseThrow()).entityId())
                .collect(Collectors.toSet());
        }
        /** Distinct chains among the observed damage events and Item occurrences. */
        Set<UUID> causes() {
            var chains = frames.stream().map(frame -> frame.orElseThrow().chainId()).collect(Collectors.toSet());
            for (var list : List.of(hits, kills, projectileHits)) list.forEach(occurrence -> chains.add(occurrence.causation().orElseThrow().chainId()));
            return chains;
        }
        long count(String code) {
            return diagnostics.stream().filter(message -> message.contains("execution.action-failed") && message.contains(code)).count();
        }
    }

    private static void run(Path directory, String kind, String power, String terrain, Scenario scenario) throws Exception {
        run(directory, kind, power, terrain, 1, ContentPlan.ChargeExhaustion.INERT, scenario);
    }

    private static void run(Path directory, String kind, String power, String terrain, int cost,
                            ContentPlan.ChargeExhaustion exhaustion, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = new ItemConeGraphTest.ConeWorld();
            server.addWorld(world);
            for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.loadChunk(x, z);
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
            var charged = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
                List.of(new ContentPlan.ChargeCapability("theatron:charges", 3, exhaustion)), item.persistentData(),
                List.of(new ContentPlan.InteractionBinding("fire", Optional.empty(), 0, false)));
            var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), new ContentPlan(source.acquiredDeploymentId(),
                source.presentationInputHash(), Map.of(KEY, charged), Map.of(),
                List.of(new ItemInteractionProgram(KEY, "fire", "click", ItemEventsContract.Kind.INTERACT))));
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                server.getPluginManager().registerEvents(runtime, plugin);
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                modules.provideCapability(ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExplosiveContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                var messages = new ArrayList<String>();
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { messages.add(message); }
                });
                modules.provideCapability(PlayerReadContract.CAPABILITY, new PlayerReadContract() {
                    @Override public boolean hasPermission(UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
                modules.provideCapability(PlayerEffectsContract.CAPABILITY, request -> { throw new AssertionError("Unexpected player mutation"); });
                var healing = modules.provideCapability(PlayerHealingContract.CAPABILITY, request -> { throw new AssertionError("A projectile never heals"); });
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
                when(context.listeners().register(any())).thenAnswer(call -> {
                    Listener listener = call.getArgument(0);
                    server.getPluginManager().registerEvents(listener, plugin);
                    return (Registration) () -> HandlerList.unregisterAll(listener);
                });
                var worldModule = new WorldModule(); worldModule.onLoad(context); worldModule.onEnable();
                // ContentModule watches World's explosions; here the runtime is bound to them directly.
                var explosions = modules.findCapability(WorldExplosionContract.CAPABILITY).orElseThrow();
                runtime.bindWorldExplosions(explosions, main);
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "player", "logic", "combat")) artifacts.add(new ArtifactRequest(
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
                    var graph = graph(kind, power, terrain, cost);
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var published = new PublishedItemPrograms(host, runtime, Map.of("explosive", graph));
                    var stage = new Stage(server, plugin, world, active, runtime, tick, main, explosions, messages, diagnostics);
                    stage.published = published;
                    stage.healing = healing;
                    runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, stage.interactions::add);
                    runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, stage.hits::add);
                    runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, stage.kills::add);
                    runtime.subscribe(ItemEventsContract.Kind.PROJECTILE_HIT, ITEM, stage.projectileHits::add);
                    runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, stage.blockBreaks::add);
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) {
                            if (event.getDamager() instanceof Projectile) return;
                            stage.damage.add(event); stage.frames.add(AbilityCausation.current());
                        }
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) { stage.breaks.add(event); }
                    }, plugin);
                    try { scenario.run(stage); published.assertCallsClosed(); } finally { published.close(); }
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }
}
