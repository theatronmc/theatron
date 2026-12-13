package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import com.apeyron.theatron.plugin.runtime.*;
import com.apeyron.theatron.plugin.resourcepack.ResourcePackDispatcher;
import com.apeyron.theatron.plugin.resourcepack.TargetResourcePackAdapter;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.KeyFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.*;
import java.util.function.Consumer;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

final class ContentModuleCutoverTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void forwardsAcceptedCustomConsumptionWithoutMechanicsThroughTheLiveFlowCapability(@TempDir Path root)
        throws Exception {
        FakeContext context = new FakeContext(root);
        ContentModule module = enable(context);
        try {
            publishMechanicsFreeItem(context);

            PlayerMock player = MockBukkit.getMock().addPlayer();
            var world = MockBukkit.getMock().addSimpleWorld("consume-forwarding");
            var origin = new org.bukkit.Location(world, 12.25, 65, -3.5, 90, 15);
            player.teleport(origin);
            ItemStack stack = context.content.createItem("theatron:lightning_sword", 1);
            stack.setAmount(7);
            var absent = new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack,
                org.bukkit.inventory.EquipmentSlot.OFF_HAND);
            MockBukkit.getMock().getPluginManager().callEvent(absent);

            List<GameplayEventSink.Occurrence> forwarded = new ArrayList<>();
            assertNotNull(context.flowAvailable, "Content must watch the existing Flow capability");
            context.flowAvailable.accept(forwarded::add);
            assertTrue(forwarded.isEmpty(), "Attaching Flow must not replay observations");
            MockBukkit.getMock().getPluginManager().callEvent(absent);
            assertTrue(forwarded.isEmpty(), "An already observed native event must remain deduplicated");

            List<ItemEventsContract.Occurrence> typed = new ArrayList<>();
            context.itemEvents.subscribe(ItemEventsContract.Kind.CONSUME,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), occurrence -> {
                    typed.add(occurrence);
                    player.teleport(new org.bukkit.Location(world, 100, 70, 100));
                });
            for (var hand : List.of(org.bukkit.inventory.EquipmentSlot.HAND,
                org.bukkit.inventory.EquipmentSlot.OFF_HAND)) {
                player.teleport(origin);
                var event = new org.bukkit.event.player.PlayerItemConsumeEvent(player, stack, hand);
                int forwardedBefore = forwarded.size();
                int typedBefore = typed.size();
                event.setCancelled(true);
                MockBukkit.getMock().getPluginManager().callEvent(event);
                assertEquals(forwardedBefore, forwarded.size(), "Cancelled consumption must not forward");
                assertEquals(typedBefore, typed.size(), "Cancelled consumption must not notify Item subscribers");
                event.setCancelled(false);
                MockBukkit.getMock().getPluginManager().callEvent(event);
                MockBukkit.getMock().getPluginManager().callEvent(event);
            }
            assertEquals(2, forwarded.size(), "Each accepted custom consume must reach Flow exactly once");
            assertEquals(2, typed.size());
            assertEquals(List.of("hand", "off_hand"),
                forwarded.stream().map(event -> event.values().get("hand")).toList());
            for (var event : forwarded) {
                assertEquals("item.consume", event.eventType());
                assertEquals(player.getUniqueId(), event.playerUuid());
                assertEquals("content:items", event.sourceCapability());
                assertEquals(Set.of("itemKey", "amount", "hand"), event.values().keySet());
                assertEquals("theatron:lightning_sword", event.values().get("itemKey"));
                assertEquals(1, event.values().get("amount"));
                assertEquals(new GameplayEventSink.Position("consume-forwarding", 12.25, 65, -3.5, 90, 15),
                    event.location(), "Capture player location before typed callbacks can move the player");
            }
            assertNotEquals(forwarded.getFirst().occurrenceId(), forwarded.getLast().occurrenceId());
            assertTrue(typed.stream().allMatch(event -> event.item().amount() == 7));
            assertEquals(7, stack.getAmount(), "Observation must not consume another item");
        } finally {
            module.onDisable();
        }
    }

    @Test
    void forwardsOnlyPhysicalCustomEquipmentChangesThroughTheLiveFlowCapability(@TempDir Path root)
        throws Exception {
        FakeContext context = new FakeContext(root);
        ContentModule module = enable(context);
        List<GameplayEventSink.Occurrence> forwarded = new ArrayList<>();
        try {
            var resource = publishMechanicsFreeItem(context);
            assertNotNull(context.flowAvailable);
            context.flowAvailable.accept(forwarded::add);

            PlayerMock player = MockBukkit.getMock().addPlayer();
            var world = MockBukkit.getMock().addSimpleWorld("equipment-forwarding");
            player.teleport(new org.bukkit.Location(world, 4.5, 65, -2.25, 90, 15));
            ItemStack stack = context.content.createItem("theatron:lightning_sword", 1);
            ItemStack empty = new ItemStack(org.bukkit.Material.AIR);
            var hand = org.bukkit.inventory.EquipmentSlot.OFF_HAND;
            var change = mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
            when(change.oldItem()).thenReturn(empty);
            when(change.newItem()).thenReturn(stack);
            var equip = new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(hand, change));
            player.getInventory().setItemInOffHand(stack);
            MockBukkit.getMock().getPluginManager().callEvent(equip);
            MockBukkit.getMock().getPluginManager().callEvent(equip);
            assertEquals(List.of("item.equip"), forwarded.stream().map(GameplayEventSink.Occurrence::eventType).toList(),
                "Physical custom equipment must reach Flow without mechanics or Item subscriptions");

            List<ItemEventsContract.Kind> lifecycle = new ArrayList<>();
            for (var kind : List.of(ItemEventsContract.Kind.EQUIP, ItemEventsContract.Kind.UNEQUIP))
                context.itemEvents.subscribe(kind,
                    new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), occurrence -> {
                        if (occurrence.slot().orElseThrow() == ItemEventsContract.Slot.OFF_HAND)
                            lifecycle.add(occurrence.kind());
                    });
            var replacement = context.materializer.prepare(ContentRuntimeFixture.context(), List.of(resource));
            replacement.apply(); replacement.publish(); replacement.awaitDurability();
            replacement.finalizePublication(); replacement.afterPublish();
            assertEquals(List.of(ItemEventsContract.Kind.UNEQUIP, ItemEventsContract.Kind.EQUIP), lifecycle,
                "Publication still retires and reseeds typed Item equipment ownership");
            assertEquals(1, forwarded.size(), "Publication must not manufacture global equipment progress");

            var removed = mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
            when(removed.oldItem()).thenReturn(stack);
            when(removed.newItem()).thenReturn(empty);
            player.getInventory().setItemInOffHand(empty);
            MockBukkit.getMock().getPluginManager().callEvent(
                new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(hand, removed)));
            player.getInventory().setItemInOffHand(stack);
            MockBukkit.getMock().getPluginManager().callEvent(
                new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(hand, change)));
            MockBukkit.getMock().getPluginManager().callEvent(
                new org.bukkit.event.player.PlayerQuitEvent(player, Component.empty()));
            assertEquals(ItemEventsContract.Kind.UNEQUIP, lifecycle.getLast());
            assertEquals(List.of("item.equip", "item.unequip", "item.equip"),
                forwarded.stream().map(GameplayEventSink.Occurrence::eventType).toList(),
                "Logout cleanup must not create a physical unequip occurrence");
            for (var event : forwarded) {
                assertEquals(player.getUniqueId(), event.playerUuid());
                assertEquals("content:items", event.sourceCapability());
                assertEquals(Map.of("itemKey", "theatron:lightning_sword", "amount", 1,
                    "equipmentSlot", "off_hand"), event.values());
                assertEquals(new GameplayEventSink.Position("equipment-forwarding", 4.5, 65, -2.25, 90, 15),
                    event.location());
            }
        } finally {
            module.onDisable();
        }
        assertEquals(3, forwarded.size(), "Module retirement must not emit synthetic global equipment events");
    }

    @Test
    void forwardsAcceptedNativeCustomBlockBreakWithoutMechanicsThroughTheLiveFlowCapability(@TempDir Path root)
        throws Exception {
        FakeContext context = new FakeContext(root);
        ContentModule module = enable(context);
        try {
            publishMechanicsFreeItem(context);
            List<GameplayEventSink.Occurrence> forwarded = new ArrayList<>();
            assertNotNull(context.flowAvailable);
            context.flowAvailable.accept(forwarded::add);

            PlayerMock player = MockBukkit.getMock().addPlayer();
            var world = MockBukkit.getMock().addSimpleWorld("break-forwarding");
            player.teleport(new org.bukkit.Location(world, 20.5, 70, 20.5));
            player.getInventory().setItemInMainHand(context.content.createItem("theatron:lightning_sword", 1));
            var block = world.getBlockAt(-3, 64, 7);
            block.setType(org.bukkit.Material.STONE);
            List<ItemEventsContract.Occurrence> typed = new ArrayList<>();
            context.itemEvents.subscribe(ItemEventsContract.Kind.BREAK,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), occurrence -> {
                    typed.add(occurrence);
                    block.setType(org.bukkit.Material.DIRT);
                });
            var event = new org.bukkit.event.block.BlockBreakEvent(block, player);
            event.setCancelled(true);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            assertTrue(forwarded.isEmpty(), "Cancelled native breaking must not reach Flow");
            assertTrue(typed.isEmpty());
            event.setCancelled(false);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            MockBukkit.getMock().getPluginManager().callEvent(event);

            assertEquals(1, forwarded.size(), "Accepted native custom breaking must reach Flow once without mechanics");
            assertEquals(1, typed.size());
            var observed = forwarded.getFirst();
            assertEquals("block.break", observed.eventType());
            assertEquals(player.getUniqueId(), observed.playerUuid());
            assertEquals("content:items", observed.sourceCapability());
            assertEquals(Map.of("blockKey", "minecraft:stone"), observed.values(),
                "Capture block type before typed callbacks mutate the world");
            assertEquals(new GameplayEventSink.Position("break-forwarding", -3, 64, 7, 0, 0), observed.location(),
                "Native block observations use block origin, not center or player location");
        } finally {
            module.onDisable();
        }
    }

    @Test
    void forwardsOnlyAcceptedNativeCustomBlockPlacementThroughTheLiveFlowCapability(@TempDir Path root)
        throws Exception {
        FakeContext context = new FakeContext(root);
        ContentModule module = enable(context);
        try {
            publishMechanicsFreeItem(context);
            List<GameplayEventSink.Occurrence> forwarded = new ArrayList<>();
            assertNotNull(context.flowAvailable);
            context.flowAvailable.accept(forwarded::add);

            PlayerMock player = MockBukkit.getMock().addPlayer();
            var world = MockBukkit.getMock().addSimpleWorld("place-forwarding");
            player.teleport(new org.bukkit.Location(world, 20.5, 70, 20.5));
            ItemStack item = context.content.createItem("theatron:lightning_sword", 1);
            player.getInventory().setItemInMainHand(item);
            var block = world.getBlockAt(-4, 65, 9);
            var replaced = block.getState();
            block.setType(org.bukkit.Material.STONE);
            var support = world.getBlockAt(-4, 64, 9);
            support.setType(org.bukkit.Material.STONE);
            List<ItemEventsContract.Occurrence> typed = new ArrayList<>();
            context.itemEvents.subscribe(ItemEventsContract.Kind.PLACE,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), occurrence -> {
                    typed.add(occurrence);
                    block.setType(org.bukkit.Material.DIRT);
                });
            var event = new org.bukkit.event.block.BlockPlaceEvent(block, replaced, support, item, player,
                true, org.bukkit.inventory.EquipmentSlot.HAND);
            event.setCancelled(true);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            event.setCancelled(false);
            event.setBuild(false);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            assertTrue(forwarded.isEmpty(), "Cancelled or forbidden native placement must not reach Flow");
            assertTrue(typed.isEmpty());

            var probeTarget = world.getBlockAt(-4, 66, 9);
            probeTarget.setType(org.bukkit.Material.AIR);
            var probe = BukkitContentPlacementEvents.preflight(java.util.List.of(probeTarget.getState()), block, item, player,
                true, org.bukkit.inventory.EquipmentSlot.HAND);
            MockBukkit.getMock().getPluginManager().callEvent(probe);
            assertTrue(!probe.isCancelled() && probe.canBuild());
            assertTrue(forwarded.isEmpty(), "Successful protection preflight is not committed native placement");
            assertTrue(typed.isEmpty());

            BukkitContentPlacementEvents.completed(player, item, probeTarget.getLocation());
            assertEquals(1, typed.size(), "Completed Content placement must still notify typed Item observers");
            assertTrue(forwarded.isEmpty(), "Completed Content placement must not masquerade as native block.place");

            block.setType(org.bukkit.Material.STONE);
            event.setBuild(true);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            MockBukkit.getMock().getPluginManager().callEvent(event);
            assertEquals(1, forwarded.size(), "Accepted native custom placement must reach Flow exactly once without mechanics");
            assertEquals(2, typed.size());
            var observed = forwarded.getFirst();
            assertEquals("block.place", observed.eventType());
            assertEquals(player.getUniqueId(), observed.playerUuid());
            assertEquals("content:items", observed.sourceCapability());
            assertEquals(Map.of("blockKey", "minecraft:stone"), observed.values(),
                "Capture placed type before typed callbacks mutate the block");
            assertEquals(new GameplayEventSink.Position("place-forwarding", -4, 65, 9, 0, 0), observed.location(),
                "Native placement uses block origin, not center or player location");
        } finally {
            module.onDisable();
        }
    }


    @Test
    void forwardsDirectCustomMeleeIncludingZeroDamageThroughTheLiveFlowCapability(@TempDir Path root)
        throws Exception {
        FakeContext context = new FakeContext(root);
        ContentModule module = enable(context);
        try {
            publishMechanicsFreeItem(context);
            List<GameplayEventSink.Occurrence> forwarded = new ArrayList<>();
            assertNotNull(context.flowAvailable);
            context.flowAvailable.accept(forwarded::add);
            List<ItemEventsContract.Occurrence> typed = new ArrayList<>();
            context.itemEvents.subscribe(ItemEventsContract.Kind.HIT,
                new RuntimeResourceReference("theatron:item", "theatron:lightning_sword"), typed::add);

            PlayerMock attacker = MockBukkit.getMock().addPlayer();
            PlayerMock victim = MockBukkit.getMock().addPlayer();
            var world = MockBukkit.getMock().addSimpleWorld("melee-forwarding");
            attacker.teleport(new org.bukkit.Location(world, 20, 70, 20));
            victim.teleport(new org.bukkit.Location(world, -2.5, 65, 8.25, 90, 15));
            ItemStack weapon = context.content.createItem("theatron:lightning_sword", 1);
            attacker.getInventory().setItemInMainHand(new ItemStack(org.bukkit.Material.STONE));
            attacker.getInventory().setItemInOffHand(weapon);
            var cause = org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK;
            MockBukkit.getMock().getPluginManager().callEvent(
                new org.bukkit.event.entity.EntityDamageByEntityEvent(attacker, victim, cause, 3.5));
            assertTrue(forwarded.isEmpty(), "An offhand Custom Item must not claim vanilla main-hand melee");
            assertTrue(typed.isEmpty());
            attacker.getInventory().setItemInMainHand(weapon);
            var cancelled = new org.bukkit.event.entity.EntityDamageByEntityEvent(attacker, victim, cause, 3.5);
            cancelled.setCancelled(true);
            MockBukkit.getMock().getPluginManager().callEvent(cancelled);
            assertTrue(forwarded.isEmpty(), "Cancelled custom melee must not reach global Flow");
            assertTrue(typed.isEmpty());

            for (double damage : List.of(0.0, 3.5)) {
                var event = new org.bukkit.event.entity.EntityDamageByEntityEvent(attacker, victim, cause, damage);
                MockBukkit.getMock().getPluginManager().callEvent(event);
                MockBukkit.getMock().getPluginManager().callEvent(event);
            }
            assertEquals(List.of("player.hit-entity", "player.damaged", "player.hit-entity", "player.damaged"),
                forwarded.stream().map(GameplayEventSink.Occurrence::eventType).toList(),
                "Uncancelled zero and positive melee must each forward one attacker/victim pair");
            for (int index = 0; index < forwarded.size(); index++) {
                var observed = forwarded.get(index);
                double damage = index < 2 ? 0.0 : 3.5;
                boolean hit = index % 2 == 0;
                assertEquals(hit ? attacker.getUniqueId() : victim.getUniqueId(), observed.playerUuid());
                assertEquals("content:items", observed.sourceCapability());
                assertEquals(hit
                    ? Map.of("entityType", "minecraft:player", "amount", damage, "weapon", "theatron:lightning_sword")
                    : Map.of("attacker", "minecraft:player", "amount", damage, "cause", "entity_attack"), observed.values());
                assertEquals(new GameplayEventSink.Position("melee-forwarding", -2.5, 65, 8.25, 90, 15),
                    observed.location());
            }
            assertEquals(4L, forwarded.stream().map(GameplayEventSink.Occurrence::occurrenceId).distinct().count());
            assertEquals(1, typed.size(), "Typed Item HIT remains positive-damage-only and deduplicated");
            assertEquals(attacker.getUniqueId(), typed.getFirst().playerId());
            assertEquals(ItemEventsContract.Slot.MAIN_HAND, typed.getFirst().slot().orElseThrow());
            assertEquals(victim.getUniqueId(), assertInstanceOf(ItemEventsContract.Entity.class,
                typed.getFirst().target().orElseThrow()).entityId());
        } finally {
            module.onDisable();
        }
    }

    @Test
    void stagesActivatesDeliversAndRestoresTheSignedLaunchFixture(@TempDir Path root)
        throws Exception {
        Assumptions.assumeTrue("paper-1.21.4".equals(exactTarget()),
            "The signed launch fixture certifies only the first-release target");
        JsonObject signed = signedFixture();
        byte[] runtimeEnvelope = signed.getAsJsonObject("envelope").toString()
            .getBytes(StandardCharsets.UTF_8);
        byte[] assetEnvelope = signed.getAsJsonObject("assetEnvelope").toString()
            .getBytes(StandardCharsets.UTF_8);
        HttpServer engine = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        engine.createContext("/runtime-envelope", exchange -> respond(exchange, runtimeEnvelope));
        engine.createContext("/asset-envelope", exchange -> respond(exchange, assetEnvelope));
        engine.start();

        FakeContext firstContext = new FakeContext(root.resolve("first"));
        ContentModule first = enable(firstContext);
        assertNotNull(firstContext.materializer);
        assertNotNull(firstContext.content);
        assertNotNull(firstContext.itemInteractions);
        assertNotNull(firstContext.itemCooldowns);
        assertFalse(firstContext.frames.containsKey("content.apply"));
        assertFalse(firstContext.frames.containsKey("content.remove"));

        ResourcePackDispatcher firstPacks = new ResourcePackDispatcher(exactTarget());
        JavaPlugin plugin = MockBukkit.createMockPlugin("TheatronResourcePackCutover");
        TargetResourcePackAdapter firstTarget = new TargetResourcePackAdapter(plugin, firstPacks);
        Path runtimeDatabase = root.resolve("protected-runtime.db");
        try {
            try (RuntimeStore store = RuntimeStore.open(runtimeDatabase)) {
                DeploymentStagingResult staged = stager(
                    signed,
                    store,
                    root.resolve("staging"),
                    "http://127.0.0.1:" + engine.getAddress().getPort())
                    .stage(notice(signed, runtimeEnvelope.length));
                assertTrue(staged.ok(), staged.message());
                RuntimeDeployment deployment = store.deployment("acquired-fixture").orElseThrow();
                OpenedDeploymentEnvelope opened = verifier(signed).open(
                    new String(deployment.envelope(), StandardCharsets.UTF_8), privateKey(signed));
                RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
                registry.register("content", firstContext.materializer);
                RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                    store,
                    new RuntimeSnapshotReader(exactTarget()),
                    registry,
                    List.of(firstTarget.activationAdapter()),
                    RuntimeAtomicTransition.direct(),
                    null);
                ActivationResult activated = offThread(firstContext, () -> coordinator.activate(
                    "acquired-fixture", opened));
                assertTrue(activated.ok(), activated.message());
            }
        } finally {
            engine.stop(0);
        }
        UUID packId = UUID.fromString("123e4567-e89b-12d3-a456-426614174001");
        assertEquals(Set.of("theatron:fixture_texture"), firstContext.content.itemKeys());
        assertEquals("acquired-fixture", firstContext.content.activeDeploymentId());
        assertEquals(packId, firstPacks.diagnostics().activePackId().orElseThrow());
        Player firstJoin = mock(Player.class);
        when(firstJoin.isOnline()).thenReturn(true);
        MockBukkit.getMock().getPluginManager().callEvent(
            new PlayerJoinEvent(firstJoin, Component.empty()));
        verify(firstJoin).addResourcePack(
            eq(packId), contains("fixture.zip"), argThat(ContentModuleCutoverTest::isFixtureSha1),
            eq("Theatron story assets"), eq(true));

        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase)) {
            RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
            registry.register("content", firstContext.materializer);
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(exactTarget()),
                registry,
                List.of(firstTarget.activationAdapter()),
                RuntimeAtomicTransition.direct(),
                null);
            ActivationResult deactivated = offThread(firstContext, () -> coordinator.deactivate(null));
            assertTrue(deactivated.ok(), deactivated.message());
        }
        assertEquals(Set.of(), firstContext.content.itemKeys());
        assertEquals(Optional.empty(), firstPacks.diagnostics().activePackId());

        firstTarget.close();
        first.onDisable();

        FakeContext restartContext = new FakeContext(root.resolve("first"));
        ContentModule restarted = enable(restartContext);
        ResourcePackDispatcher restoredPacks = new ResourcePackDispatcher(exactTarget());
        TargetResourcePackAdapter restoredTarget = new TargetResourcePackAdapter(plugin, restoredPacks);
        try (RuntimeStore store = RuntimeStore.open(runtimeDatabase)) {
            store.recoverAfterRestart();
            String activeDeploymentId = store.activeDeploymentId().orElseThrow();
            RuntimeDeployment persisted = store.deployment(activeDeploymentId).orElseThrow();
            OpenedDeploymentEnvelope reopened = verifier(signed).open(
                new String(persisted.envelope(), StandardCharsets.UTF_8), privateKey(signed));
            RuntimeMaterializerRegistryImpl registry = new RuntimeMaterializerRegistryImpl();
            registry.register("content", restartContext.materializer);
            RuntimeActivationCoordinator coordinator = new RuntimeActivationCoordinator(
                store,
                new RuntimeSnapshotReader(exactTarget()),
                registry,
                List.of(restoredTarget.activationAdapter()),
                RuntimeAtomicTransition.direct(),
                null);
            ActivationResult restored = offThread(
                restartContext, () -> coordinator.restoreActive(reopened));
            assertTrue(restored.ok(), restored.message());
        }
        assertEquals(Set.of("theatron:fixture_texture"), restartContext.content.itemKeys());
        assertEquals("acquired-fixture", restartContext.content.activeDeploymentId());
        Player restartJoin = mock(Player.class);
        when(restartJoin.isOnline()).thenReturn(true);
        MockBukkit.getMock().getPluginManager().callEvent(
            new PlayerJoinEvent(restartJoin, Component.empty()));
        verify(restartJoin).addResourcePack(
            eq(packId), contains("fixture.zip"), argThat(ContentModuleCutoverTest::isFixtureSha1),
            eq("Theatron story assets"), eq(true));
        assertTrue(restartContext.sendAttempts > 0, "the Engine seam remained unavailable during restore");
        // Pack delivery is verified above; PlayerMock does not implement addResourcePack on join.
        restoredTarget.close();
        PlayerMock operator = MockBukkit.getMock().addPlayer("RestartOperator");
        operator.setOp(true);
        PlayerMock target = MockBukkit.getMock().addPlayer("RestartTarget");
        CommandDispatcher<CommandSourceStack> commands = new CommandDispatcher<>();
        commands.register(restartContext.command);
        int sendAttemptsBeforeGrant = restartContext.sendAttempts;
        assertEquals(1, commands.execute(
            "give RestartTarget theatron:fixture_texture 1", source(operator)));
        assertEquals(1, count(target, restartContext.content, "theatron:fixture_texture"));
        var cooldown = new ItemCooldownKey(target.getUniqueId(),
            new RuntimeResourceReference("theatron:item", "theatron:fixture_texture"), "theatron:spell");
        assertTrue(restartContext.itemReads.cooldownReady(cooldown));
        var cooldownRequest = new ItemCooldownContract.Request(cooldown, 1_728_000);
        assertEquals(ItemCooldownContract.Result.APPLIED,
            restartContext.itemCooldowns.setCooldown(cooldownRequest).getCompletion().toCompletableFuture().join());
        assertFalse(restartContext.itemReads.cooldownReady(cooldown));
        target.getInventory().setHeldItemSlot(0);
        assertEquals("theatron:fixture_texture", restartContext.itemReads.read(
            target.getUniqueId(), ItemReadContract.Hand.MAIN).orElseThrow().item().key());
        List<ItemEventsContract.Occurrence> interactions = new ArrayList<>();
        Registration observation = restartContext.itemEvents.subscribe(ItemEventsContract.Kind.INTERACT,
            new RuntimeResourceReference("theatron:item", "theatron:fixture_texture"), interactions::add);
        var interaction = new org.bukkit.event.player.PlayerInteractEvent(target,
            org.bukkit.event.block.Action.RIGHT_CLICK_AIR, target.getInventory().getItemInMainHand(),
            null, org.bukkit.block.BlockFace.SELF, org.bukkit.inventory.EquipmentSlot.HAND);
        interaction.setUseItemInHand(org.bukkit.event.Event.Result.ALLOW);
        MockBukkit.getMock().getPluginManager().callEvent(interaction);
        assertEquals(1, interactions.size());
        var unbound = new ItemInteractionContract.Request(target.getUniqueId(),
            new RuntimeResourceReference("theatron:item", "theatron:fixture_texture"), "not-published",
            interactions.getFirst().sourceId().orElseThrow());
        assertEquals(ItemInteractionContract.Result.MISSING_BINDING,
            restartContext.itemInteractions.submit(unbound).getCompletion().toCompletableFuture().join());
        assertEquals(1, count(target, restartContext.content, "theatron:fixture_texture"));
        assertEquals(sendAttemptsBeforeGrant, restartContext.sendAttempts,
            "grant must remain local while the Engine is offline");
        var inventoryRequest = new com.apeyron.theatron.api.content.ItemInventoryContract.Request(target.getUniqueId(),
            new com.apeyron.theatron.api.content.ItemInventoryContract.Vanilla("minecraft:ender_pearl"), 20,
            com.apeyron.theatron.api.content.ItemInventoryContract.Operation.GIVE);
        assertEquals(com.apeyron.theatron.api.content.ItemInventoryContract.Result.APPLIED,
            restartContext.itemInventory.inventory(inventoryRequest).getCompletion().toCompletableFuture().join());
        assertEquals(20, java.util.Arrays.stream(target.getInventory().getContents())
            .filter(stack -> stack != null && stack.getType() == org.bukkit.Material.ENDER_PEARL).mapToInt(ItemStack::getAmount).sum());
        restarted.onDisable();
        assertThrows(IllegalStateException.class, () -> restartContext.itemInventory.inventory(inventoryRequest));
        assertThrows(IllegalStateException.class, () -> restartContext.itemReads.cooldownReady(cooldown));
        assertThrows(IllegalStateException.class, () -> restartContext.itemCooldowns.setCooldown(cooldownRequest));
        assertThrows(IllegalStateException.class, () -> restartContext.itemInteractions.submit(unbound));
        assertThrows(IllegalStateException.class, () -> restartContext.itemReads.read(
            target.getUniqueId(), ItemReadContract.Hand.MAIN));
        observation.close();
        MockBukkit.getMock().getPluginManager().callEvent(interaction);
        assertEquals(1, interactions.size());
    }

    private static com.apeyron.theatron.api.runtime.RuntimeResourceView publishMechanicsFreeItem(FakeContext context) throws Exception {
        JsonObject fixture = ContentRuntimeFixture.json();
        JsonObject body = fixture.getAsJsonObject("body");
        body.add("mechanics", new JsonArray());
        body.add("recipes", new JsonArray());
        body.add("capabilities", new JsonArray());
        var resource = ContentRuntimeFixture.resource(fixture);
        var prepared = context.materializer.prepare(ContentRuntimeFixture.context(), List.of(resource));
        prepared.apply(); prepared.publish(); prepared.awaitDurability();
        prepared.finalizePublication(); prepared.afterPublish();
        return resource;
    }

    private static ContentModule enable(FakeContext context) {
        ContentModule module = new ContentModule(StatefulContentFixture.items());
        module.onLoad(context);
        module.onEnable();
        return module;
    }

    private static JsonObject signedFixture() throws IOException {
        try (var input = ContentModuleCutoverTest.class.getResourceAsStream(
            "/sealed-runtime-envelope.fixture.json")) {
            return JsonParser.parseString(new String(
                Objects.requireNonNull(input).readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
        }
    }

    private static boolean isFixtureSha1(byte[] actual) {
        byte[] expected = new byte[20];
        Arrays.fill(expected, (byte) 0xee);
        return Arrays.equals(expected, actual);
    }

    private static DeploymentStager stager(
        JsonObject fixture,
        RuntimeStore store,
        Path staging,
        String engineUrl
    ) throws Exception {
        return new DeploymentStager(
            () -> engineUrl,
            () -> Optional.of("server-token"),
            (method, path, body) -> Map.of(
                "X-Theatron-Proof-Timestamp", "2026-08-20T00:00:00Z",
                "X-Theatron-Proof-Nonce", "vertical-fixture-nonce",
                "X-Theatron-Proof-Signature", "vertical-fixture-signature"),
            verifier(fixture),
            privateKey(fixture),
            store,
            staging,
            TheatronHttp.newClient(Runnable::run));
    }

    private static SealedDeploymentEnvelopeVerifier verifier(JsonObject fixture) throws Exception {
        return new SealedDeploymentEnvelopeVerifier(
            fixture.get("tenantId").getAsString(),
            fixture.get("serverId").getAsString(),
            fixture.get("installationId").getAsString(),
            fixture.get("wrappingKeyFingerprint").getAsString(),
            SealedDeploymentEnvelopeVerifier.importEcdsaPublicKeyPem(
                fixture.get("productRootPublicKeyPem").getAsString()));
    }

    private static PrivateKey privateKey(JsonObject fixture) throws Exception {
        String pem = fixture.get("installationPrivateKeyPem").getAsString();
        byte[] der = Base64.getDecoder().decode(pem
            .replace("-----BEGIN PRIVATE KEY-----", "")
            .replace("-----END PRIVATE KEY-----", "")
            .replaceAll("\\s", ""));
        return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der));
    }

    private static Frames.DeploymentAvailable notice(JsonObject fixture, long runtimeSizeBytes) {
        JsonObject payload = new JsonObject();
        payload.addProperty("available", true);
        payload.addProperty("deliveryId", "delivery-fixture");
        payload.addProperty("acquiredDeploymentId", "acquired-fixture");
        payload.addProperty("runtimeSnapshotContentHash",
            fixture.getAsJsonObject("envelope").getAsJsonObject("metadata")
                .get("runtimeSnapshotContentHash").getAsString());
        payload.addProperty("protocolVersion", 2);
        payload.addProperty("runtimeEnvelopePath", "/runtime-envelope");
        payload.addProperty("runtimeEnvelopeSizeBytes", runtimeSizeBytes);
        payload.addProperty("assetEnvelopeCount", 1);
        payload.addProperty("requestedAt", "2026-08-20T00:00:00Z");
        JsonObject asset = new JsonObject();
        asset.addProperty("hash", fixture.get("assetHash").getAsString());
        asset.addProperty("mediaType", "image/png");
        asset.addProperty("sizeBytes", 7);
        asset.addProperty("logicalPath", "textures/fixture.png");
        asset.addProperty("envelopePath", "/asset-envelope");
        JsonArray assets = new JsonArray();
        assets.add(asset);
        payload.add("assetEnvelopeRefs", assets);
        return Frames.deploymentAvailable(payload);
    }

    private static void respond(HttpExchange exchange, byte[] bytes) throws IOException {
        assertEquals("Bearer server-token", exchange.getRequestHeaders().getFirst("Authorization"));
        assertEquals("vertical-fixture-signature",
            exchange.getRequestHeaders().getFirst("X-Theatron-Proof-Signature"));
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private static String exactTarget() {
        return System.getProperty("theatron.target", "paper-1.21.4");
    }

    private static CommandSourceStack source(Player player) {
        CommandSourceStack source = mock(CommandSourceStack.class);
        when(source.getSender()).thenReturn(player);
        return source;
    }

    private static int count(Player player, ContentProvider provider, String key) {
        return Arrays.stream(player.getInventory().getStorageContents())
            .filter(Objects::nonNull)
            .filter(stack -> key.equals(provider.itemKey(stack)))
            .mapToInt(ItemStack::getAmount)
            .sum();
    }

    private static <T> T offThread(FakeContext context, java.util.concurrent.Callable<T> task)
        throws Exception {
        java.util.concurrent.CompletableFuture<T> result = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
            try { return task.call(); }
            catch (Exception failure) { throw new java.util.concurrent.CompletionException(failure); }
        });
        while (!result.isDone()) {
            Runnable mainThreadTask = context.mainThreadTasks.poll(1, TimeUnit.SECONDS);
            if (mainThreadTask != null) mainThreadTask.run();
        }
        return result.join();
    }

    private static final class FakeContext implements ModuleContext {
        private final File dataFolder;
        private final Map<String, Consumer<JsonObject>> frames = new HashMap<>();
        private final BlockingQueue<Runnable> mainThreadTasks = new LinkedBlockingQueue<>();
        private RuntimeMaterializer materializer;
        private ContentProvider content;
        private ItemReadContract itemReads;
        private ItemEventsContract itemEvents;
        private ItemInteractionContract itemInteractions;
        private ItemCooldownContract itemCooldowns;
        private com.apeyron.theatron.api.content.ItemInventoryContract itemInventory;
        private LiteralArgumentBuilder<CommandSourceStack> command;
        private int sendAttempts;
        private Consumer<GameplayEventSink> flowAvailable;

        private FakeContext(Path dataFolder) {
            this.dataFolder = dataFolder.toFile();
            assertTrue(this.dataFolder.isDirectory() || this.dataFolder.mkdirs());
        }

        @Override public String moduleId() { return "content"; }
        @Override public Logger logger() { return Logger.getLogger("content-module-cutover-test"); }
        @Override public File dataFolder() { return dataFolder; }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() {
            return new MainThread() {
                @Override public void execute(Runnable task) {
                    if (Bukkit.isPrimaryThread()) task.run();
                    else mainThreadTasks.add(task);
                }
                @Override public Registration later(long delayTicks, Runnable task) { return () -> {}; }
                @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                    return () -> {};
                }
            };
        }
        @Override public AsyncExecutor async() { return Runnable::run; }
        @Override public ListenerRegistry listeners() {
            return listener -> {
                MockBukkit.getMock().getPluginManager().registerEvents(listener, MockBukkit.createMockPlugin());
                return () -> org.bukkit.event.HandlerList.unregisterAll(listener);
            };
        }
        @Override public CommandRegistry commands() {
            return new CommandRegistry() {
                @Override public Registration contribute(LiteralArgumentBuilder<CommandSourceStack> node) {
                    command = node;
                    return () -> {};
                }
                @Override public boolean availableImmediately() { return true; }
            };
        }
        @Override public CapabilityRegistry capabilities() {
            return new CapabilityRegistry() {
                @Override public <T> Registration provide(Capability<T> capability, T implementation) {
                    if (capability.equals(ContentProvider.CAPABILITY)) content = (ContentProvider) implementation;
                    if (capability.equals(ItemReadContract.CAPABILITY)) itemReads = (ItemReadContract) implementation;
                    if (capability.equals(ItemEventsContract.CAPABILITY)) itemEvents = (ItemEventsContract) implementation;
                    if (capability.equals(ItemInteractionContract.CAPABILITY)) itemInteractions = (ItemInteractionContract) implementation;
                    if (capability.equals(ItemCooldownContract.CAPABILITY)) itemCooldowns = (ItemCooldownContract) implementation;
                    if (capability.equals(com.apeyron.theatron.api.content.ItemInventoryContract.CAPABILITY))
                        itemInventory = (com.apeyron.theatron.api.content.ItemInventoryContract) implementation;
                    return () -> {};
                }
                @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
                @Override public <T> Registration watch(
                    Capability<T> capability, Consumer<T> available, Runnable unavailable
                ) {
                    if (capability.equals(GameplayEventSink.CAPABILITY)) {
                        flowAvailable = sink -> available.accept(capability.type().cast(sink));
                        return () -> { flowAvailable = null; unavailable.run(); };
                    }
                    return () -> {};
                }
                @Override public Set<String> availableIds() { return Set.of(); }
            };
        }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() {
            return candidate -> { materializer = candidate; return () -> {}; };
        }
        @Override public FrameRegistry frames() {
            return (type, handler) -> { frames.put(type, handler); return () -> frames.remove(type); };
        }
        @Override public ModuleRegistry modules() {
            return new ModuleRegistry() {
                @Override public boolean isEnabled(String id) { return false; }
                @Override public Optional<String> version(String id) { return Optional.empty(); }
                @Override public Set<String> enabledIds() { return Set.of(); }
            };
        }
        @Override public void send(String frame) {
            sendAttempts++;
            throw new IllegalStateException("Engine offline");
        }
        @Override public boolean sendMapBatch(
            String replacementKey, List<String> frames, MapBatchDelivery delivery
        ) {
            sendAttempts++;
            throw new IllegalStateException("Engine offline");
        }
    }
}
