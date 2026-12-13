package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

final class ItemExtensionRuntimeTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;
    private final AtomicInteger tick = new AtomicInteger();
    private final List<Throwable> failures = new ArrayList<>();
    private final java.util.concurrent.atomic.AtomicReference<com.apeyron.theatron.api.flow.GameplayEventSink> flowSink = new java.util.concurrent.atomic.AtomicReference<>();

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        active = new ActiveContentRuntime(StatefulContentFixture.items(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add, flowSink::get);
        MockBukkit.getMock().getPluginManager().registerEvents(runtime, MockBukkit.createMockPlugin());
        player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInMainHand(active.createItem(KEY, 1));
    }

    @AfterEach void tearDown() {
        if (runtime != null) { runtime.close(); HandlerList.unregisterAll(runtime); }
        MockBukkit.unmock();
    }

    @Test void containerRevisionIsReadableOnlyForAnOpenView() {
        ContentContainerSessions sessions = new ContentContainerSessions();
        runtime.attachContainers(sessions);
        assertTrue(runtime.containerRevision(player.getUniqueId()).isEmpty(), "no view, nothing to present");

        var session = new ContentContainerSessions.Session(ContentContainerSessions.Owner.backpack(java.util.UUID.randomUUID()), KEY,
            Bukkit.createInventory(null, 9), player.getUniqueId(), 0L, -1, stack -> false);
        assertTrue(sessions.open(session));
        assertTrue(runtime.containerRevision(player.getUniqueId()).isEmpty(), "a reservation has none either");

        sessions.opened(session);
        assertTrue(runtime.containerRevision(player.getUniqueId()).isPresent());
        assertEquals(sessions.revision(player.getUniqueId()), runtime.containerRevision(player.getUniqueId()),
            "the Extension reads exactly the revision a move is checked against");
    }

    @Test void actionLocationIsDetachedBeforeGlobalCallbacksAndKeepsBlockCenter() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, events::add);
        runtime.subscribe(ItemEventsContract.Kind.CONSUME, ITEM, events::add);
        var world = player.getWorld();
        var block = world.getBlockAt(-10, 64, 20);
        block.setType(Material.STONE);
        player.teleport(new org.bukkit.Location(world, 2.25, 70.5, -4.125, 90, -45));
        flowSink.set(occurrence -> player.teleport(new org.bukkit.Location(world, 100, 80, 100)));
        runtime.onBreak(new org.bukkit.event.block.BlockBreakEvent(block, player));
        assertEquals(new com.apeyron.theatron.api.world.WorldLocation(world.getUID(), -9.5, 64.5, 20.5, 0, 0),
            events.getFirst().actionLocation());
        player.teleport(new org.bukkit.Location(world, 2.25, 70.5, -4.125, 90, -45));
        runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player,
            player.getInventory().getItemInMainHand(), EquipmentSlot.HAND));
        assertEquals(new com.apeyron.theatron.api.world.WorldLocation(world.getUID(), 2.25, 70.5, -4.125, 90, -45),
            events.getLast().actionLocation());
        assertEquals(100, player.getLocation().getX());
    }

    @Test void completedPlacementKeepsExactFractionalLocationAndDoesNotForwardSyntheticGlobalEvent() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.PLACE, ITEM, events::add);
        flowSink.set(occurrence -> fail("Completed Content placement is typed-only"));
        var point = new org.bukkit.Location(player.getWorld(), -9.25, 64.75, 20.125, 90, -45);
        BukkitContentPlacementEvents.completed(player, player.getInventory().getItemInMainHand(), point);
        point.setX(100);
        assertEquals(1, events.size());
        assertEquals(new com.apeyron.theatron.api.world.WorldLocation(player.getWorld().getUID(),
            -9.25, 64.75, 20.125, 90, -45), events.getFirst().actionLocation());
        assertEquals(-10, assertInstanceOf(ItemEventsContract.Block.class, events.getFirst().target().orElseThrow()).position().x());
    }

    @Test void equipmentAndRetirementBatchesKeepOneLocationDespiteSubscriberMovement() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        var origin = new org.bukkit.Location(player.getWorld(), 2.25, 70.5, -4.125, 90, -45);
        var moved = new org.bukkit.Location(player.getWorld(), 100, 80, 100);
        for (var kind : List.of(ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP))
            runtime.subscribe(kind, ITEM, occurrence -> { events.add(occurrence); player.teleport(moved); });
        var change = org.mockito.Mockito.mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(active.createItem(KEY, 1));
        player.teleport(origin);
        runtime.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
            java.util.Map.of(EquipmentSlot.HEAD, change, EquipmentSlot.FEET, change)));
        assertEquals(2, events.size());
        var expected = new com.apeyron.theatron.api.world.WorldLocation(player.getWorld().getUID(),
            2.25, 70.5, -4.125, 90, -45);
        assertTrue(events.stream().allMatch(occurrence -> expected.equals(occurrence.actionLocation())));
        events.clear(); player.teleport(origin);
        runtime.replaceContent(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        flowSink.set(occurrence -> fail("Retirement is typed-only"));
        runtime.afterPublication();
        assertEquals(2, events.size());
        assertTrue(events.stream().allMatch(occurrence -> occurrence.kind() == ItemEventsContract.Kind.UNEQUIP
            && expected.equals(occurrence.actionLocation())));
    }

    @Test void explicitProjectileLaunchKeepsItemAfterHandChangeAndUsesCurrentFacing() throws Exception {
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "Launcher"));
        MockBukkit.getMock().addPlayer(player);
        var launched = new ArrayList<org.bukkit.entity.Arrow>();
        // MockBukkit's launch does not add entities or set shooters; emulate only this Paper seam.
        org.mockito.Mockito.doAnswer(call -> {
            var arrow = org.mockito.Mockito.spy(player.getWorld().spawn(player.getEyeLocation(), org.bukkit.entity.Arrow.class));
            org.mockito.Mockito.doReturn(player).when(arrow).getShooter();
            assertNull(call.getArgument(1), "Paper launches with native defaults before Item velocity is applied");
            call.<java.util.function.Consumer<org.bukkit.entity.Arrow>>getArgument(2).accept(arrow);
            launched.add(arrow);
            player.teleport(new org.bukkit.Location(player.getWorld(), 0, 64, 0, 90, 0));
            return arrow;
        }).when(player).launchProjectile(org.mockito.Mockito.eq(org.bukkit.entity.Arrow.class),
            org.mockito.Mockito.isNull(), org.mockito.Mockito.any());
        var typed = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.PROJECTILE_HIT, ITEM, typed::add);
        player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
        player.teleport(new org.bukkit.Location(player.getWorld(), 0, 64, 0, 0, 0));
        var result = runtime.launch(new com.apeyron.theatron.api.content.ItemProjectileContract.Request(
            player.getUniqueId(), ITEM, "minecraft:arrow", 8)).getCompletion().toCompletableFuture().join();
        assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.DISPATCHED, result);
        assertEquals(1, launched.size());
        var arrow = launched.getFirst();
        assertEquals(player, arrow.getShooter());
        assertEquals(-8, arrow.getVelocity().getX(), 1e-12);
        assertEquals(0, arrow.getVelocity().getY(), 1e-12);
        assertEquals(0, arrow.getVelocity().getZ(), 1e-12);
        var target = MockBukkit.getMock().addPlayer();
        runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow, target));
        assertEquals(1, typed.size());
        assertEquals(ITEM, typed.getFirst().item().item());
        assertEquals(player.getUniqueId(), typed.getFirst().playerId());
        assertTrue(typed.getFirst().slot().isEmpty(), "Authored launch must not invent a physical hand");
        arrow.teleport(new org.bukkit.Location(player.getWorld(), 3.25, 70.5, -9.125, 45, -30));
        runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow));
        assertEquals(2, typed.size());
        assertTrue(typed.getLast().target().isEmpty());
        assertEquals(new com.apeyron.theatron.api.world.WorldLocation(player.getWorld().getUID(),
            3.25, 70.5, -9.125, 45, -30), typed.getLast().actionLocation());
        runtime.replaceContent(ContentRuntimeFixture.plan());
        runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow, target));
        assertEquals(2, typed.size(), "Publication must retire attribution even for the same Item key");
    }

    @Test void explicitProjectileSupportsEveryLegacyTypeWithExactMinimumVelocity() {
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "ProjectileTypes"));
        MockBukkit.getMock().addPlayer(player);
        player.teleport(new org.bukkit.Location(player.getWorld(), 0, 64, 0, 0, 0));
        var expected = java.util.Map.<String, Class<? extends org.bukkit.entity.Projectile>>ofEntries(
            java.util.Map.entry("arrow", org.bukkit.entity.Arrow.class),
            java.util.Map.entry("spectral_arrow", org.bukkit.entity.SpectralArrow.class),
            java.util.Map.entry("trident", org.bukkit.entity.Trident.class),
            java.util.Map.entry("egg", org.bukkit.entity.Egg.class),
            java.util.Map.entry("ender_pearl", org.bukkit.entity.EnderPearl.class),
            java.util.Map.entry("experience_bottle", org.bukkit.entity.ThrownExpBottle.class),
            java.util.Map.entry("fireball", org.bukkit.entity.Fireball.class),
            java.util.Map.entry("small_fireball", org.bukkit.entity.SmallFireball.class),
            java.util.Map.entry("dragon_fireball", org.bukkit.entity.DragonFireball.class),
            java.util.Map.entry("wither_skull", org.bukkit.entity.WitherSkull.class),
            java.util.Map.entry("llama_spit", org.bukkit.entity.LlamaSpit.class),
            java.util.Map.entry("wind_charge", org.bukkit.entity.WindCharge.class),
            java.util.Map.entry("snowball", org.bukkit.entity.Snowball.class));
        for (var entry : expected.entrySet()) {
            // Assert adapter class selection. Actual Paper support for all types remains a live gate.
            var projectile = org.mockito.Mockito.mock(entry.getValue());
            org.mockito.Mockito.when(projectile.isValid()).thenReturn(true);
            org.mockito.Mockito.when(projectile.getPersistentDataContainer()).thenReturn(
                new ItemStack(Material.PAPER).getItemMeta().getPersistentDataContainer());
            org.mockito.Mockito.doAnswer(call -> {
                call.<java.util.function.Consumer<org.bukkit.entity.Projectile>>getArgument(2).accept(projectile);
                return projectile;
            }).when(player).launchProjectile(org.mockito.Mockito.eq(entry.getValue()), org.mockito.Mockito.isNull(), org.mockito.Mockito.any());
            var request = new com.apeyron.theatron.api.content.ItemProjectileContract.Request(player.getUniqueId(), ITEM,
                "minecraft:" + entry.getKey(), 0.05);
            assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.DISPATCHED,
                runtime.launch(request).getCompletion().toCompletableFuture().join(), entry.getKey());
            org.mockito.Mockito.verify(projectile).setVelocity(org.mockito.Mockito.argThat(velocity ->
                velocity.getX() == 0 && velocity.getY() == 0 && velocity.getZ() == 0.05));
        }
    }

    @Test void explicitProjectileRejectsUnavailableOwnersAndInvalidRequestsBeforeSpawning() {
        var id = player.getUniqueId();
        for (double velocity : new double[] {0, Math.nextDown(0.05), Math.nextUp(8.0), Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new com.apeyron.theatron.api.content.ItemProjectileContract.Request(
                id, ITEM, "minecraft:arrow", velocity));
        for (String key : List.of("arrow", "other:arrow", "minecraft:", "minecraft:ARROW"))
            assertThrows(IllegalArgumentException.class, () -> new com.apeyron.theatron.api.content.ItemProjectileContract.Request(id, ITEM, key, 1));
        assertThrows(java.util.concurrent.CompletionException.class, () -> runtime.launch(
            new com.apeyron.theatron.api.content.ItemProjectileContract.Request(id, ITEM, "minecraft:pig", 1))
            .getCompletion().toCompletableFuture().join());
        assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.ITEM_UNAVAILABLE, runtime.launch(
            new com.apeyron.theatron.api.content.ItemProjectileContract.Request(id,
                new RuntimeResourceReference("theatron:item", "theatron:missing"), "minecraft:arrow", 1))
            .getCompletion().toCompletableFuture().join());
        assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.PLAYER_UNAVAILABLE, runtime.launch(
            new com.apeyron.theatron.api.content.ItemProjectileContract.Request(java.util.UUID.randomUUID(), ITEM, "minecraft:arrow", 1))
            .getCompletion().toCompletableFuture().join());
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.launch(
            new com.apeyron.theatron.api.content.ItemProjectileContract.Request(id, ITEM, "minecraft:arrow", 1)));
    }

    @Test void explicitProjectileLaunchRetirementAndCancellationNeverLeaveAttribution() throws Exception {
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "RetiringLauncher"));
        MockBukkit.getMock().addPlayer(player);
        var typed = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.PROJECTILE_HIT, ITEM, typed::add);
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        for (String retirement : List.of("cancel", "invocation", "direction", "publication")) {
            var launched = new ArrayList<org.bukkit.entity.Arrow>();
            org.mockito.Mockito.doAnswer(call -> {
                var arrow = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
                org.mockito.Mockito.doReturn(player).when(arrow).getShooter();
                call.<java.util.function.Consumer<org.bukkit.entity.Arrow>>getArgument(2).accept(arrow);
                assertTrue(arrow.getPersistentDataContainer().has(new org.bukkit.NamespacedKey("theatron", "item_observation_owner")),
                    "Ownership must be set before Paper launch callbacks");
                launched.add(arrow);
                if (retirement.equals("cancel")) arrow.remove();
                if (retirement.equals("invocation")) allowed.set(false);
                if (retirement.equals("publication")) runtime.replaceContent(ContentRuntimeFixture.plan());
                return arrow;
            }).when(player).launchProjectile(org.mockito.Mockito.eq(org.bukkit.entity.Arrow.class),
                org.mockito.Mockito.isNull(), org.mockito.Mockito.any());
            allowed.set(true);
            if (retirement.equals("direction")) org.mockito.Mockito.doAnswer(call -> {
                allowed.set(false); return call.callRealMethod();
            }).when(player).getEyeLocation();
            var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
                if (!allowed.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
            }, () -> runtime.launch(new com.apeyron.theatron.api.content.ItemProjectileContract.Request(
                player.getUniqueId(), ITEM, "minecraft:arrow", 0.05)));
            if (retirement.equals("cancel")) assertEquals(com.apeyron.theatron.api.content.ItemProjectileContract.Result.LAUNCH_REJECTED,
                operation.getCompletion().toCompletableFuture().join());
            else assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
            assertEquals(1, launched.size()); assertFalse(launched.getFirst().isValid());
            runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(launched.getFirst(), player));
            assertTrue(typed.isEmpty(), retirement);
            org.mockito.Mockito.doCallRealMethod().when(player).getEyeLocation();
        }
    }

    @Test void consumeSinkLossFailureAndReentrantReplacementRespectItemLifetime() {
        var typed = new ArrayList<ItemEventsContract.Occurrence>();
        var forwarded = new ArrayList<com.apeyron.theatron.api.flow.GameplayEventSink.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.CONSUME, ITEM, typed::add);
        var stack = active.createItem(KEY, 1);
        flowSink.set(forwarded::add);
        runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, EquipmentSlot.HAND));
        assertEquals(1, forwarded.size()); assertEquals(1, typed.size());
        flowSink.set(null);
        var whileAbsent = new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, EquipmentSlot.HAND);
        runtime.onConsume(whileAbsent);
        assertEquals(1, forwarded.size()); assertEquals(2, typed.size());
        flowSink.set(forwarded::add);
        runtime.onConsume(whileAbsent);
        assertEquals(1, forwarded.size()); assertEquals(2, typed.size());
        var expectedFailure = new IllegalStateException("Flow observer failed");
        flowSink.set(event -> { throw expectedFailure; });
        runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, EquipmentSlot.HAND));
        assertEquals(List.of(expectedFailure), failures);
        assertEquals(3, typed.size(), "A failed Flow observer must not suppress valid Item observers");
        flowSink.set(event -> {
            forwarded.add(event);
            runtime.replaceContent(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        });
        runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, EquipmentSlot.HAND));
        assertEquals(2, forwarded.size());
        assertEquals(3, typed.size(), "A replaced generation must not resume typed delivery");
        runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, EquipmentSlot.HAND));
        assertEquals(2, forwarded.size(), "A retired Item must not forward again");
    }

    @Test void meleeInteractionCannotRewriteCapturedGlobalPositionOrRenewRetiredVictim() {
        for (boolean retire : List.of(false, true)) {
            var victim = MockBukkit.getMock().addPlayer();
            victim.teleport(new org.bukkit.Location(player.getWorld(), 10.25, 64.5, -3.75));
            var forwarded = new ArrayList<com.apeyron.theatron.api.flow.GameplayEventSink.Occurrence>();
            flowSink.set(forwarded::add);
            var subscription = runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, occurrence -> {
                victim.teleport(new org.bukkit.Location(player.getWorld(), 90, 70, 90));
                if (retire) runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(victim,
                    net.kyori.adventure.text.Component.empty()));
            });
            runtime.onHit(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, victim,
                org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3.5));
            subscription.close();
            assertEquals(retire ? 1 : 2, forwarded.size());
            assertTrue(forwarded.stream().allMatch(event -> event.location().x() == 10.25
                && event.location().y() == 64.5 && event.location().z() == -3.75));
        }
    }

    @Test void meleeReplacementDuringAttackerCallbackStopsVictimAndTypedDelivery() {
        var victim = MockBukkit.getMock().addPlayer();
        var typed = new ArrayList<ItemEventsContract.Occurrence>();
        var forwarded = new ArrayList<com.apeyron.theatron.api.flow.GameplayEventSink.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, typed::add);
        flowSink.set(event -> {
            forwarded.add(event);
            runtime.replaceContent(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        });
        runtime.onHit(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, victim,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3.5));
        assertEquals(1, forwarded.size());
        assertEquals("player.hit-entity", forwarded.getFirst().eventType());
        assertEquals(player.getUniqueId(), forwarded.getFirst().playerUuid());
        assertTrue(typed.isEmpty(), "Replacement must stop the old generation's typed HIT");
        runtime.onHit(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, victim,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3.5));
        assertEquals(1, forwarded.size(), "Retired custom weapon must not create new global progress");
    }

    @Test void readsDetachedActiveItemAndDoesNotResolveRetiredOrVanillaStacks() {
        var captured = runtime.read(player.getUniqueId(), ItemReadContract.Hand.MAIN).orElseThrow();
        assertEquals(ITEM, captured.item());
        assertEquals("acq_R7m2kP9", captured.deploymentId());
        assertEquals(1, captured.amount());
        player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
        assertTrue(runtime.read(player.getUniqueId(), ItemReadContract.Hand.MAIN).isEmpty());
        assertEquals(1, captured.amount());
        player.getInventory().setItemInMainHand(active.createItem(KEY, 1));
        active.activate(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        assertTrue(runtime.read(player.getUniqueId(), ItemReadContract.Hand.MAIN).isEmpty());
    }

    @Test void emitsOnceForMainHandAndHonorsDenialAndClosedSubscriptions() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        var registration = runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
        interact(EquipmentSlot.HAND, Event.Result.ALLOW);
        interact(EquipmentSlot.HAND, Event.Result.ALLOW);
        interact(EquipmentSlot.OFF_HAND, Event.Result.ALLOW);
        assertEquals(1, events.size());
        assertEquals(ItemEventsContract.Button.RIGHT, events.getFirst().button().orElseThrow());
        assertEquals(player.getUniqueId(), events.getFirst().playerId());
        assertInstanceOf(ItemEventsContract.Air.class, events.getFirst().target().orElseThrow());
        tick.incrementAndGet();
        interact(EquipmentSlot.HAND, Event.Result.DENY);
        assertEquals(1, events.size());
        registration.close(); registration.close();
        interact(EquipmentSlot.HAND, Event.Result.ALLOW);
        assertEquals(1, events.size());
        assertTrue(failures.isEmpty());
    }

    @Test void rejectsCallsAfterCloseAndOffServerThread() throws Exception {
        try (var worker = java.util.concurrent.Executors.newSingleThreadExecutor()) {
            var error = assertThrows(java.util.concurrent.ExecutionException.class,
                () -> worker.submit(() -> runtime.read(player.getUniqueId(), ItemReadContract.Hand.MAIN)).get());
            assertInstanceOf(IllegalStateException.class, error.getCause());
        }
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.read(player.getUniqueId(), ItemReadContract.Hand.MAIN));
        assertThrows(IllegalStateException.class,
            () -> runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {}));
    }

    @Test void capturesBlockAndEntityTargetsAndChecksEachDenialChannel() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
        var world = MockBukkit.getMock().addSimpleWorld("targets");
        var block = world.getBlockAt(2, 3, 4);
        block.setType(Material.STONE);
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
            player.getInventory().getItemInMainHand(), block, BlockFace.UP, EquipmentSlot.HAND);
        event.setUseInteractedBlock(Event.Result.DENY);
        event.setUseItemInHand(Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        event.setUseInteractedBlock(Event.Result.ALLOW);
        event.setUseItemInHand(Event.Result.DENY);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        assertTrue(events.isEmpty());
        event.setUseItemInHand(Event.Result.DEFAULT);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        var captured = assertInstanceOf(ItemEventsContract.Block.class, events.getFirst().target().orElseThrow());
        block.setType(Material.DIRT);
        assertEquals("minecraft:stone", captured.material());
        assertEquals(2, captured.position().x());
        assertEquals(world.getUID(), captured.position().worldId());
        tick.incrementAndGet();
        var target = MockBukkit.getMock().addPlayer();
        var entityEvent = new PlayerInteractEntityEvent(player, target, EquipmentSlot.HAND);
        entityEvent.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(entityEvent);
        assertEquals(1, events.size());
        entityEvent.setCancelled(false);
        MockBukkit.getMock().getPluginManager().callEvent(entityEvent);
        assertEquals(2, events.size());
        assertEquals(target.getUniqueId(),
            assertInstanceOf(ItemEventsContract.Entity.class, events.getLast().target().orElseThrow()).entityId());
        assertTrue(assertInstanceOf(ItemEventsContract.Entity.class, events.getLast().target().orElseThrow()).living());
        tick.incrementAndGet();
        var dropped = world.dropItem(world.getSpawnLocation(), new org.bukkit.inventory.ItemStack(Material.STONE));
        MockBukkit.getMock().getPluginManager().callEvent(new PlayerInteractEntityEvent(player, dropped, EquipmentSlot.HAND));
        var nonliving = assertInstanceOf(ItemEventsContract.Entity.class, events.getLast().target().orElseThrow());
        assertEquals(dropped.getUniqueId(), nonliving.entityId());
        assertFalse(nonliving.living());
    }

    @Test void isolatesCallbacksAndStopsRetiredGenerationDuringDelivery() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {
            throw new IllegalStateException("broken observer");
        });
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored ->
            active.activate(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH)));
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> fail("retired generation delivered"));
        interact(EquipmentSlot.HAND, Event.Result.DEFAULT);
        assertEquals(1, events.size());
        assertEquals("broken observer", failures.getFirst().getMessage());
        tick.incrementAndGet();
        interact(EquipmentSlot.HAND, Event.Result.ALLOW);
        assertEquals(1, events.size());
    }

    @Test void boundsSubscriptionsAndReleasesCapacityOnIdempotentClose() {
        var registrations = new ArrayList<com.apeyron.theatron.api.Registration>();
        for (int i = 0; i < 512; i++)
            registrations.add(runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {}));
        assertThrows(IllegalStateException.class,
            () -> runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {}));
        registrations.getFirst().close();
        registrations.getFirst().close();
        assertDoesNotThrow(() -> runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {}));
        assertThrows(IllegalStateException.class,
            () -> runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {}));
    }

    @Test void keepsDistinctTargetsWithinOneTick() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
        var first = MockBukkit.getMock().addPlayer();
        var second = MockBukkit.getMock().addPlayer();
        MockBukkit.getMock().getPluginManager().callEvent(
            new PlayerInteractEntityEvent(player, first, EquipmentSlot.HAND));
        MockBukkit.getMock().getPluginManager().callEvent(
            new PlayerInteractEntityEvent(player, second, EquipmentSlot.HAND));
        MockBukkit.getMock().getPluginManager().callEvent(
            new PlayerInteractEntityEvent(player, first, EquipmentSlot.HAND));
        assertEquals(2, events.size());
    }

    @Test void capsPerTickObservationsAndRecoversOnNextTick() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
        var world = MockBukkit.getMock().addSimpleWorld("budget");
        for (int x = 0; x < 257; x++) {
            var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
                player.getInventory().getItemInMainHand(), world.getBlockAt(x, 3, 4),
                BlockFace.UP, EquipmentSlot.HAND);
            MockBukkit.getMock().getPluginManager().callEvent(event);
        }
        assertEquals(256, events.size());
        tick.incrementAndGet();
        interact(EquipmentSlot.HAND, Event.Result.DEFAULT);
        assertEquals(257, events.size());
    }

    @Test void honorsRemovalAndDefersNewSubscribersDuringDelivery() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        var removed = new java.util.concurrent.atomic.AtomicReference<com.apeyron.theatron.api.Registration>();
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> {
            removed.get().close();
            runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, events::add);
            interact(EquipmentSlot.HAND, Event.Result.DEFAULT);
        });
        removed.set(runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, ignored -> fail("removed listener")));
        interact(EquipmentSlot.HAND, Event.Result.DEFAULT);
        assertTrue(events.isEmpty());
        tick.incrementAndGet();
        interact(EquipmentSlot.HAND, Event.Result.DEFAULT);
        assertEquals(1, events.size());
    }

    @Test void observesOnlyAcceptedPositiveDamage() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, events::add);
        var target = MockBukkit.getMock().addPlayer();
        var denied = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3);
        denied.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(denied);
        var zero = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 0);
        MockBukkit.getMock().getPluginManager().callEvent(zero);
        assertTrue(events.isEmpty());
        var accepted = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3);
        MockBukkit.getMock().getPluginManager().callEvent(accepted);
        assertEquals(1, events.size());
        assertEquals(ITEM, events.getFirst().item().item());
        assertTrue(events.getFirst().button().isEmpty(), "damage is not an inferred click");
        assertTrue(assertInstanceOf(ItemEventsContract.Entity.class, events.getFirst().target().orElseThrow()).living());
        assertEquals(3, events.getFirst().damage().orElseThrow());
    }

    @SuppressWarnings({"deprecation", "removal"})
    @Test void hitDamageIsAcceptedFinalDamageCappedAtTheVictimsHealthWhileKillsKeepAttribution() {
        var hits = new ArrayList<ItemEventsContract.Occurrence>();
        var kills = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, hits::add);
        runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, kills::add);
        var cause = org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK;
        // Armour and a shield reduce final damage; the raw base damage is never reported.
        var armoured = MockBukkit.getMock().addPlayer();
        for (double reduction : new double[]{-5, -8}) {
            tick.incrementAndGet();
            var modifiers = new java.util.EnumMap<org.bukkit.event.entity.EntityDamageEvent.DamageModifier, Double>(java.util.Map.of(
                org.bukkit.event.entity.EntityDamageEvent.DamageModifier.BASE, 8.0,
                reduction == -5 ? org.bukkit.event.entity.EntityDamageEvent.DamageModifier.ARMOR
                    : org.bukkit.event.entity.EntityDamageEvent.DamageModifier.BLOCKING, reduction));
            var functions = new java.util.EnumMap<org.bukkit.event.entity.EntityDamageEvent.DamageModifier,
                com.google.common.base.Function<? super Double, Double>>(org.bukkit.event.entity.EntityDamageEvent.DamageModifier.class);
            modifiers.keySet().forEach(modifier -> functions.put(modifier, com.google.common.base.Functions.constant(-0.0)));
            MockBukkit.getMock().getPluginManager().callEvent(
                new org.bukkit.event.entity.EntityDamageByEntityEvent(player, armoured, cause, modifiers, functions));
        }
        assertEquals(List.of(3.0), hits.stream().map(hit -> hit.damage().orElseThrow()).toList());
        // Overkill counts only the health the victim had; the kill still belongs to the accepted blow.
        tick.incrementAndGet();
        var dying = MockBukkit.getMock().addPlayer();
        dying.setHealth(2.5);
        var lethal = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, dying, cause, 9);
        MockBukkit.getMock().getPluginManager().callEvent(lethal);
        assertEquals(2.5, hits.getLast().damage().orElseThrow());
        dying.setLastDamageCause(lethal);
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityDeathEvent(dying,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        assertEquals(1, kills.size());
        assertTrue(kills.getFirst().damage().isEmpty());
        // A victim with no health left takes nothing, so there is no typed HIT and no Item source.
        tick.incrementAndGet();
        var dead = org.mockito.Mockito.spy(MockBukkit.getMock().addPlayer());
        org.mockito.Mockito.doReturn(0.0).when(dead).getHealth();
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, dead, cause, 4));
        assertEquals(2, hits.size());
    }

    @Test void killUsesAcceptedDamageItemEvenAfterHeldItemChanges() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, events::add);
        var target = MockBukkit.getMock().addPlayer();
        var damage = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3);
        MockBukkit.getMock().getPluginManager().callEvent(damage);
        target.setLastDamageCause(damage);
        player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
        var death = new org.bukkit.event.entity.EntityDeathEvent(target,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>());
        MockBukkit.getMock().getPluginManager().callEvent(death);
        MockBukkit.getMock().getPluginManager().callEvent(death);
        assertEquals(1, events.size());
        assertEquals(ITEM, events.getFirst().item().item());
        assertTrue(assertInstanceOf(ItemEventsContract.Entity.class, events.getFirst().target().orElseThrow()).living());
    }

    @Test void generatedHitsAndKillsCarryTheirFrameWhileNativeOnesRootANewChain() {
        var hits = new ArrayList<ItemEventsContract.Occurrence>();
        var kills = new ArrayList<ItemEventsContract.Occurrence>();
        var frames = new ArrayList<java.util.Optional<AbilityCausation>>();
        runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, occurrence -> { hits.add(occurrence); frames.add(AbilityCausation.current()); });
        runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, kills::add);
        var cause = org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK;
        var target = MockBukkit.getMock().addPlayer();
        var plugins = MockBukkit.getMock().getPluginManager();
        plugins.callEvent(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target, cause, 2));
        var root = AbilityCausation.root(ITEM, java.util.Optional.of("strike"));
        var generated = root.generate("theatron:world.damage-entity").orElseThrow();
        // Work that is running but generated nothing is not an ability's event: the hit stays native.
        tick.incrementAndGet();
        AbilityCausation.within(root, () -> { plugins.callEvent(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target, cause, 2)); return null; });
        tick.incrementAndGet();
        var lethal = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target, cause, 30);
        AbilityCausation.within(generated, () -> { plugins.callEvent(lethal); return null; });
        assertEquals(List.of(java.util.Optional.empty(), java.util.Optional.empty(), java.util.Optional.of(generated)),
            hits.stream().map(ItemEventsContract.Occurrence::causation).toList());
        // Subscribers run inside the chain they observe: a native hit roots one, a generated hit continues its own.
        var nativeFrame = frames.getFirst().orElseThrow();
        assertEquals(0, nativeFrame.depth()); assertFalse(nativeFrame.generated()); assertEquals(java.util.Optional.of(ITEM), nativeFrame.item());
        var continued = frames.getLast().orElseThrow();
        assertEquals(generated.chainId(), continued.chainId()); assertEquals(1, continued.depth());
        assertFalse(continued.generated()); assertTrue(continued.binding().isEmpty(), "a subscriber is not a binding");
        assertTrue(AbilityCausation.current().isEmpty());
        // The kill arrives later from Paper's death, outside any frame, and still carries the killing hit's causation.
        target.setLastDamageCause(lethal);
        tick.incrementAndGet();
        plugins.callEvent(new org.bukkit.event.entity.EntityDeathEvent(target,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        assertEquals(1, kills.size());
        assertEquals(java.util.Optional.of(generated), kills.getFirst().causation());
    }

    @Test void generatedBreaksCarryTheirFrameWhileNativeBreaksRootANewChain() {
        var breaks = new ArrayList<ItemEventsContract.Occurrence>();
        var frames = new ArrayList<java.util.Optional<AbilityCausation>>();
        runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, occurrence -> { breaks.add(occurrence); frames.add(AbilityCausation.current()); });
        var world = player.getWorld();
        var blocks = new ArrayList<org.bukkit.block.Block>();
        for (int x = 0; x < 3; x++) { var block = world.getBlockAt(x, 64, 3); block.setType(Material.STONE); blocks.add(block); }
        runtime.onBreak(new org.bukkit.event.block.BlockBreakEvent(blocks.get(0), player));
        var root = AbilityCausation.root(ITEM, java.util.Optional.of("mine"));
        var generated = root.generate("theatron:farming.area-mining").orElseThrow();
        tick.incrementAndGet();
        AbilityCausation.within(generated, () -> { runtime.onBreak(new org.bukkit.event.block.BlockBreakEvent(blocks.get(1), player)); return null; });
        // Work that is running but generated nothing does not make a break generated.
        tick.incrementAndGet();
        AbilityCausation.within(root, () -> { runtime.onBreak(new org.bukkit.event.block.BlockBreakEvent(blocks.get(2), player)); return null; });
        assertEquals(List.of(java.util.Optional.empty(), java.util.Optional.of(generated), java.util.Optional.empty()),
            breaks.stream().map(ItemEventsContract.Occurrence::causation).toList());
        // A subscriber of the generated break runs inside its chain, lineage included.
        var continued = frames.get(1).orElseThrow();
        assertEquals(generated.chainId(), continued.chainId()); assertEquals(1, continued.depth());
        assertTrue(continued.descendsFrom("theatron:farming.area-mining"));
        assertEquals(0, frames.get(0).orElseThrow().depth());
        assertTrue(AbilityCausation.current().isEmpty());
    }

    @Test void cancelledDeathIsNoKillEvenWhereIgnoreCancelledIsNotHonoured() {
        var kills = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, kills::add);
        var target = MockBukkit.getMock().addPlayer();
        var damage = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 30);
        MockBukkit.getMock().getPluginManager().callEvent(damage);
        target.setLastDamageCause(damage);
        var death = new org.bukkit.event.entity.EntityDeathEvent(target,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>());
        death.setCancelled(true);
        runtime.onDeath(death);
        assertTrue(kills.isEmpty());
    }

    @Test void identicalGeneratedObservationsInOneChainReachObserversOnceWhilePaperListenersSeeEveryEvent() throws Exception {
        var hits = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, hits::add);
        var raised = new AtomicInteger();
        var plugins = MockBukkit.getMock().getPluginManager();
        plugins.registerEvents(new org.bukkit.event.Listener() {
            @org.bukkit.event.EventHandler(priority = org.bukkit.event.EventPriority.MONITOR)
            public void observe(org.bukkit.event.entity.EntityDamageByEntityEvent event) { raised.incrementAndGet(); }
        }, MockBukkit.createMockPlugin());
        var cause = org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK;
        var first = MockBukkit.getMock().addPlayer(); var second = MockBukkit.getMock().addPlayer();
        var root = AbilityCausation.root(ITEM, java.util.Optional.of("strike"));
        var generated = root.generate("theatron:world.damage-entity").orElseThrow();
        java.util.function.BiConsumer<AbilityCausation, PlayerMock> hit = (frame, victim) -> AbilityCausation.within(frame, () -> {
            tick.incrementAndGet();
            plugins.callEvent(new org.bukkit.event.entity.EntityDamageByEntityEvent(player, victim, cause, 1));
            return null;
        });
        hit.accept(generated, first); hit.accept(generated, first);
        assertEquals(1, hits.size(), "the second identical generated hit is a duplicate within the chain");
        assertEquals(2, raised.get(), "Paper listeners saw both events; nothing was cancelled");
        // A different target, a deeper level or another chain is a different observation.
        hit.accept(generated, second);
        hit.accept(generated.admitting(ITEM, java.util.Optional.of("strike")).generate("theatron:world.damage-entity").orElseThrow(), first);
        hit.accept(AbilityCausation.root(ITEM, java.util.Optional.of("strike")).generate("theatron:world.damage-entity").orElseThrow(), first);
        assertEquals(4, hits.size());
        // A Content replacement forgets every chain.
        runtime.replaceContent(ContentRuntimeFixture.plan()); runtime.afterPublication();
        hit.accept(generated, first);
        assertEquals(5, hits.size());
        assertEquals(6, raised.get());
    }

    @Test void projectileKeepsLaunchItemAfterSwitchAndRetiresWithContent() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.PROJECTILE_HIT, ITEM, events::add);
        var projectile = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
        org.mockito.Mockito.doReturn(player).when(projectile).getShooter();
        var target = MockBukkit.getMock().addPlayer();
        MockBukkit.getMock().getPluginManager().callEvent(
            new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(player,
                player.getInventory().getItemInMainHand(), projectile));
        player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
        MockBukkit.getMock().getPluginManager().callEvent(
            new org.bukkit.event.entity.ProjectileHitEvent(projectile, target));
        assertEquals(1, events.size());
        assertEquals(ITEM, events.getFirst().item().item());
        assertTrue(events.getFirst().slot().isEmpty(), "throwable launch does not declare a hand");
        assertTrue(assertInstanceOf(ItemEventsContract.Entity.class, events.getFirst().target().orElseThrow()).living());
        var previous = active.activate(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        active.activate(previous);
        tick.incrementAndGet();
        MockBukkit.getMock().getPluginManager().callEvent(
            new org.bukkit.event.entity.ProjectileHitEvent(projectile, target));
        assertEquals(1, events.size());
    }

    @Test void observesAcceptedBlockAndConsumptionEventsButNotPlacementPreflight() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        for (var kind : List.of(ItemEventsContract.Kind.BREAK, ItemEventsContract.Kind.PLACE,
            ItemEventsContract.Kind.CONSUME)) runtime.subscribe(kind, ITEM, events::add);
        var world = MockBukkit.getMock().addSimpleWorld("block-events");
        var block = world.getBlockAt(1, 2, 3);
        block.setType(Material.STONE);
        var broken = new org.bukkit.event.block.BlockBreakEvent(block, player);
        broken.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(broken);
        assertTrue(events.isEmpty());
        broken.setCancelled(false);
        MockBukkit.getMock().getPluginManager().callEvent(broken);
        assertEquals(ItemEventsContract.Kind.BREAK, events.getFirst().kind());
        var placed = new org.bukkit.event.block.BlockPlaceEvent(block, block.getState(), block,
            player.getInventory().getItemInMainHand(), player, false, EquipmentSlot.HAND);
        MockBukkit.getMock().getPluginManager().callEvent(placed);
        assertEquals(1, events.size());
        placed.setBuild(true);
        MockBukkit.getMock().getPluginManager().callEvent(placed);
        assertEquals(2, events.size());
        world.getBlockAt(1, 3, 3).setType(Material.AIR);
        var probe = BukkitContentPlacementEvents.preflight(java.util.List.of(world.getBlockAt(1, 3, 3).getState()), block,
            player.getInventory().getItemInMainHand(), player, true, EquipmentSlot.HAND);
        MockBukkit.getMock().getPluginManager().callEvent(probe);
        assertTrue(!probe.isCancelled() && probe.canBuild());
        assertEquals(2, events.size(), "synthetic protection probe is not a placement");
        var consume = new org.bukkit.event.player.PlayerItemConsumeEvent(player,
            player.getInventory().getItemInMainHand(), EquipmentSlot.HAND);
        consume.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(consume);
        assertEquals(2, events.size());
        consume.setCancelled(false);
        MockBukkit.getMock().getPluginManager().callEvent(consume);
        assertEquals(3, events.size());
        assertTrue(events.getLast().target().isEmpty(), "consumption has no external target");
    }

    /** ADR-0138: drop and pickup are observations after the uncancelled vanilla event; nothing here can cancel it. */
    @Test void observesDropAndPickupOnceAfterTheUncancelledEventAndNeverForOtherStacksOrEntities() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.DROP, ITEM, events::add);
        runtime.subscribe(ItemEventsContract.Kind.PICKUP, ITEM, events::add);
        var world = player.getWorld();
        var origin = new org.bukkit.Location(world, 2.25, 70.5, -4.125, 90, -45);
        player.teleport(origin);
        var stack = active.createItem(KEY, 5);
        var dropped = world.dropItem(player.getLocation(), stack);
        var drop = new org.bukkit.event.player.PlayerDropItemEvent(player, dropped);
        drop.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(drop);
        assertTrue(events.isEmpty(), "a cancelled drop runs nothing");
        drop.setCancelled(false);
        MockBukkit.getMock().getPluginManager().callEvent(drop);
        assertEquals(1, events.size(), "one observation per event");
        assertFalse(drop.isCancelled(), "the observation never cancels the event");
        var observed = events.getFirst();
        assertEquals(ItemEventsContract.Kind.DROP, observed.kind());
        assertEquals(ITEM, observed.item().item());
        assertEquals(5, observed.item().amount());
        assertEquals(Material.PAPER.getKey().toString(), observed.item().material());
        assertEquals(new com.apeyron.theatron.api.world.WorldLocation(world.getUID(), 2.25, 70.5, -4.125, 90, -45), observed.actionLocation());
        assertTrue(observed.target().isEmpty() && observed.slot().isEmpty() && observed.button().isEmpty());

        var pickup = new org.bukkit.event.entity.EntityPickupItemEvent(player, dropped, 0);
        pickup.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(pickup);
        assertEquals(1, events.size(), "a cancelled pickup runs nothing");
        pickup.setCancelled(false);
        MockBukkit.getMock().getPluginManager().callEvent(pickup);
        assertEquals(2, events.size(), "a stack the player just dropped is one drop and one pickup");
        assertEquals(ItemEventsContract.Kind.PICKUP, events.getLast().kind());
        assertEquals(5, events.getLast().item().amount());
        assertFalse(pickup.isCancelled());

        var vanilla = world.dropItem(player.getLocation(), new ItemStack(Material.STONE, 3));
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerDropItemEvent(player, vanilla));
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityPickupItemEvent(player, vanilla, 0));
        assertEquals(2, events.size(), "a stack that is no Theatron Item is not observed");
        var zombie = world.spawn(player.getLocation(), org.bukkit.entity.Zombie.class);
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityPickupItemEvent(zombie, dropped, 0));
        assertEquals(2, events.size(), "a mob or hopper picking the Item up is not a player");
        assertTrue(failures.isEmpty());
    }

    @Test void observesEquipAndUnequipWithoutPollingAndClosesItOnLogout() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.EQUIP, ITEM, events::add);
        runtime.subscribe(ItemEventsContract.Kind.UNEQUIP, ITEM, events::add);
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(active.createItem(KEY, 1));
        var event = new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
            java.util.Map.of(EquipmentSlot.HEAD, change));
        MockBukkit.getMock().getPluginManager().callEvent(event);
        MockBukkit.getMock().getPluginManager().callEvent(event);
        assertEquals(1, events.size());
        assertEquals(ItemEventsContract.Kind.EQUIP, events.getFirst().kind());
        assertEquals(ItemEventsContract.Slot.HEAD, events.getFirst().slot().orElseThrow());
        var logout = new org.bukkit.event.player.PlayerQuitEvent(player,
            net.kyori.adventure.text.Component.empty());
        MockBukkit.getMock().getPluginManager().callEvent(logout);
        MockBukkit.getMock().getPluginManager().callEvent(logout);
        assertEquals(2, events.size());
        assertEquals(ItemEventsContract.Kind.UNEQUIP, events.getLast().kind());
        assertEquals(List.of(ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP),
            events.stream().map(ItemEventsContract.Occurrence::kind).toList());
    }

    @Test void replacementDuringEquipmentBatchCannotReviveRemainingOccurrences() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.EQUIP, ITEM, occurrence -> {
            events.add(occurrence);
            var previous = active.activate(ContentPlan.empty("temporary", ContentRuntimeFixture.PRESENTATION_HASH));
            active.activate(previous);
        });
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(active.createItem(KEY, 1));
        MockBukkit.getMock().getPluginManager().callEvent(
            new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
                java.util.Map.of(EquipmentSlot.HEAD, change, EquipmentSlot.FEET, change)));
        assertEquals(1, events.size());
    }

    @Test void bowDamageAndKillKeepOffhandAttributionAndLogoutInvalidatesProjectile() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        for (var kind : List.of(ItemEventsContract.Kind.HIT, ItemEventsContract.Kind.KILL,
            ItemEventsContract.Kind.PROJECTILE_HIT)) runtime.subscribe(kind, ITEM, events::add);
        var projectile = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
        org.mockito.Mockito.doReturn(player).when(projectile).getShooter();
        var bow = active.createItem(KEY, 1);
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityShootBowEvent(
            player, bow, null, projectile, EquipmentSlot.OFF_HAND, 1, true));
        player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
        var target = MockBukkit.getMock().addPlayer();
        var damage = new org.bukkit.event.entity.EntityDamageByEntityEvent(projectile, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.PROJECTILE, 3);
        MockBukkit.getMock().getPluginManager().callEvent(damage);
        target.setLastDamageCause(damage);
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.EntityDeathEvent(target,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        assertEquals(List.of(ItemEventsContract.Kind.HIT, ItemEventsContract.Kind.KILL),
            events.stream().map(ItemEventsContract.Occurrence::kind).toList());
        assertTrue(events.stream().allMatch(event -> event.slot().orElseThrow() == ItemEventsContract.Slot.OFF_HAND));
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(bow);
        MockBukkit.getMock().getPluginManager().callEvent(
            new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
                java.util.Map.of(EquipmentSlot.HEAD, change)));
        runtime.subscribe(ItemEventsContract.Kind.UNEQUIP, ITEM, ignored ->
            MockBukkit.getMock().getPluginManager().callEvent(
                new org.bukkit.event.entity.ProjectileHitEvent(projectile, target)));
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerQuitEvent(player,
            net.kyori.adventure.text.Component.empty()));
        tick.incrementAndGet();
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.entity.ProjectileHitEvent(projectile, target));
        assertEquals(2, events.size());
    }

    @Test void blockBreakObservationUsesOnlyAcceptedPaperOutcome() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, events::add);
        var world = MockBukkit.getMock().addSimpleWorld("break-outcomes");
        var block = world.getBlockAt(4, 5, 6);
        block.setType(Material.STONE);

        var denied = new org.bukkit.event.block.BlockBreakEvent(block, player);
        denied.setCancelled(true);
        MockBukkit.getMock().getPluginManager().callEvent(denied);
        assertTrue(events.isEmpty());

        var accepted = new org.bukkit.event.block.BlockBreakEvent(block, player);
        MockBukkit.getMock().getPluginManager().callEvent(accepted);
        assertEquals(1, events.size());
        assertEquals(ItemEventsContract.Kind.BREAK, events.getFirst().kind());
        assertTrue(events.getFirst().sourceId().isPresent());
    }

    @Test void worldChangeRetiresPlayerEquipmentDamageAndProjectileAttribution() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        for (var kind : List.of(ItemEventsContract.Kind.HIT, ItemEventsContract.Kind.KILL,
            ItemEventsContract.Kind.PROJECTILE_HIT, ItemEventsContract.Kind.EQUIP,
            ItemEventsContract.Kind.UNEQUIP)) runtime.subscribe(kind, ITEM, events::add);

        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(active.createItem(KEY, 1));
        runtime.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
            java.util.Map.of(EquipmentSlot.HEAD, change)));

        var target = MockBukkit.getMock().addPlayer();
        var damage = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
            org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3);
        runtime.onHit(damage);
        target.setLastDamageCause(damage);

        var projectile = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
        org.mockito.Mockito.doReturn(player).when(projectile).getShooter();
        runtime.onLaunch(new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(
            player, active.createItem(KEY, 1), projectile));

        runtime.onWorldChange(new org.bukkit.event.player.PlayerChangedWorldEvent(player, player.getWorld()));
        runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(target,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(projectile, target));

        assertEquals(1, events.stream().filter(event -> event.kind() == ItemEventsContract.Kind.HIT).count());
        assertEquals(1, events.stream().filter(event -> event.kind() == ItemEventsContract.Kind.EQUIP).count());
        assertEquals(1, events.stream().filter(event -> event.kind() == ItemEventsContract.Kind.UNEQUIP).count());
        assertEquals(0, events.stream().filter(event -> event.kind() == ItemEventsContract.Kind.KILL).count());
        assertEquals(0, events.stream().filter(event -> event.kind() == ItemEventsContract.Kind.PROJECTILE_HIT).count());
    }

    @Test void duplicateEquipmentRemovalRemainsEmptyAcrossCallbacks() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.UNEQUIP, ITEM, events::add);
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(active.createItem(KEY, 1));
        org.mockito.Mockito.when(change.newItem()).thenReturn(new ItemStack(Material.AIR));
        for (int i = 0; i < 2; i++) {
            MockBukkit.getMock().getPluginManager().callEvent(
                new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
                    java.util.Map.of(EquipmentSlot.HEAD, change)));
            tick.incrementAndGet();
        }
        assertEquals(1, events.size());
    }

    @Test void logoutInsideEquipmentCallbackStopsRemainingBatchAndSubscribers() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        runtime.subscribe(ItemEventsContract.Kind.EQUIP, ITEM, occurrence -> {
            events.add(occurrence);
            MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerQuitEvent(player,
                net.kyori.adventure.text.Component.empty()));
        });
        runtime.subscribe(ItemEventsContract.Kind.EQUIP, ITEM, ignored -> fail("retired subscriber delivery"));
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(active.createItem(KEY, 1));
        MockBukkit.getMock().getPluginManager().callEvent(
            new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
                java.util.Map.of(EquipmentSlot.HEAD, change, EquipmentSlot.FEET, change)));
        assertEquals(1, events.size());
    }

    @Test void contentReplacementRetiresAndReseedsEquipmentThroughOwningPublisher() {
        var events = new ArrayList<ItemEventsContract.Occurrence>();
        for (var kind : List.of(ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP))
            runtime.subscribe(kind, ITEM, occurrence -> {
                if (occurrence.slot().orElseThrow() == ItemEventsContract.Slot.HEAD) events.add(occurrence);
            });
        player.getInventory().setHelmet(active.createItem(KEY, 1));
        var change = org.mockito.Mockito.mock(
            io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
        org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
        org.mockito.Mockito.when(change.newItem()).thenReturn(player.getInventory().getHelmet());
        MockBukkit.getMock().getPluginManager().callEvent(
            new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player,
                java.util.Map.of(EquipmentSlot.HEAD, change)));
        var previous = active.snapshot();
        runtime.replaceContent(ContentPlan.empty("replacement", ContentRuntimeFixture.PRESENTATION_HASH));
        assertEquals(1, events.size(), "publication cannot call observers inside the atomic gate");
        runtime.afterPublication();
        runtime.replaceContent(previous);
        runtime.afterPublication();
        MockBukkit.getMock().getPluginManager().callEvent(new org.bukkit.event.player.PlayerQuitEvent(player,
            net.kyori.adventure.text.Component.empty()));
        assertEquals(List.of(ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP,
            ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP),
            events.stream().map(ItemEventsContract.Occurrence::kind).toList());
    }

    private void interact(EquipmentSlot hand, Event.Result result) {
        var event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR,
            player.getInventory().getItem(hand), null, BlockFace.SELF, hand);
        event.setUseItemInHand(result);
        MockBukkit.getMock().getPluginManager().callEvent(event);
    }
}
