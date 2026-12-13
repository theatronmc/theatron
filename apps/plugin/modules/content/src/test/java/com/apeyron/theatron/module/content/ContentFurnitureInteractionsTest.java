package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentInteractionPreflight;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Hand;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.EntitiesLoadEvent;
import org.bukkit.event.world.EntitiesUnloadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * Interactions with placed furniture on actual world cells, and the furniture reads and events Extensions get: admission decided
 * at HIGHEST (reach, access, protection, usability), one interaction per click whatever hands Paper reports, occurrences only from
 * commit points and never on a refusal, removable subscriptions, generation and provider retirement, and an Extension's request
 * through a real protection preflight. Disk and later ticks are queues the test drives, so no future is ever waited on.
 */
final class ContentFurnitureInteractionsTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String CHAIR = ContentFurnitureProfileContractTest.CHAIR;
    private static final String TABLE = ContentFurnitureProfileContractTest.TABLE;
    private static final String MARBLE = "theatron:marble";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-furniture-interactions-test");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronFurnitureInteractions");
        world = server.addSimpleWorld("furniture");
        world.loadChunk(0, 0);
        world.loadChunk(1, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Admission.

    @Test
    void aRightClickOnAnOwnedHitboxOrBarrierIsOneAdmittedInteractionWithItsOriginHandAndState() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            ContentFurnitureInstance table = placed(h, 2, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            List<ContentFurnitureInteractions.Admission> sessions = new ArrayList<>();
            h.furniture.interactions().onAdmitted(sessions::add);
            PlayerMock visitor = visitor(2, 2);

            PlayerInteractEntityEvent click = use(visitor, hitbox(table), EquipmentSlot.HAND);
            assertFalse(click.isCancelled(), "an admitted click is left as protection left it");
            assertEquals(1, seen.size());
            Occurrence occurrence = seen.get(0);
            assertEquals(Kind.INTERACTED, occurrence.kind());
            assertEquals(table.instanceId(), occurrence.furniture().instanceId());
            assertEquals(table.anchor(), occurrence.furniture().anchor());
            assertEquals(ITEM, occurrence.furniture().item());
            assertEquals(0, occurrence.furniture().orientation());
            assertEquals(0, occurrence.furniture().stateRevision(), "the current state is the reference's revision");
            assertEquals(Optional.of(visitor.getUniqueId()), occurrence.playerId());
            var interaction = occurrence.interaction().orElseThrow();
            assertEquals(Origin.HITBOX, interaction.origin());
            assertEquals(Hand.MAIN, interaction.hand());
            assertFalse(interaction.sneaking());
            assertEquals(Optional.empty(), interaction.state(), "a table without states names none");
            assertEquals(1, sessions.size(), "one session per interaction");
            assertEquals(sessions.get(0).interactionId(), interaction.interactionId());

            // A real client targets the barrier around an enclosed hitbox: its use is the same interaction.
            h.tick();
            visitor.setSneaking(true);
            PlayerInteractEvent barrier = useBarrier(visitor, block(at(3, 64, 2)), EquipmentSlot.HAND);
            assertEquals(Event.Result.DENY, barrier.useItemInHand(), "the held item never acts on the furniture");
            assertNotEquals(Event.Result.DENY, barrier.useInteractedBlock(), "the block guard leaves the furniture's use to it");
            assertEquals(2, seen.size());
            assertEquals(Origin.BARRIER, seen.get(1).interaction().orElseThrow().origin());
            assertTrue(seen.get(1).interaction().orElseThrow().sneaking(), "sneaking with empty hands still uses it");
            assertNotEquals(interaction.interactionId(), seen.get(1).interaction().orElseThrow().interactionId());

            // Reads: by instance and by any occupied cell; none acquires a session or changes anything.
            var health = h.furniture.health();
            assertEquals(Optional.of(occurrence.furniture()), h.furniture.events().byInstance(table.instanceId()));
            assertEquals(Optional.of(occurrence.furniture()), h.furniture.events().at(at(2, 64, 2)));
            assertEquals(Optional.of(occurrence.furniture()), h.furniture.events().at(at(3, 64, 2)));
            assertTrue(h.furniture.events().at(at(4, 64, 2)).isEmpty());
            assertTrue(h.furniture.events().byInstance(UUID.randomUUID()).isEmpty());
            assertEquals(2, sessions.size());
            assertEquals(health, h.furniture.health());
        }
    }

    @Test
    void mainAndOffHandEventsOfOneClickAreOneInteractionAndOneSession() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            ContentFurnitureInstance chair = placed(h, 2, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            List<ContentFurnitureInteractions.Admission> sessions = new ArrayList<>();
            h.furniture.interactions().onAdmitted(sessions::add);
            PlayerMock visitor = visitor(2, 2);

            use(visitor, hitbox(chair), EquipmentSlot.HAND);
            use(visitor, hitbox(chair), EquipmentSlot.OFF_HAND);
            assertEquals(1, seen.size(), "Paper's off-hand repeat is the same click");
            assertEquals(1, sessions.size());
            // An Extension's request in the same tick is that same interaction too.
            var again = admit(h, visitor, chair);
            assertEquals(AbilityOutcome.APPLIED, again.outcome());
            assertEquals(Optional.of(sessions.get(0).interactionId()), again.interactionId());
            assertEquals(1, seen.size());

            // The next tick is a new click; whichever hand comes first names it.
            h.tick();
            use(visitor, hitbox(chair), EquipmentSlot.OFF_HAND);
            use(visitor, hitbox(chair), EquipmentSlot.HAND);
            assertEquals(2, seen.size());
            assertEquals(Hand.OFF, seen.get(1).interaction().orElseThrow().hand());
            // Another player's click is their own interaction.
            use(visitor(2, 2), hitbox(chair), EquipmentSlot.HAND);
            assertEquals(3, seen.size());
            assertEquals(3, sessions.size());
        }
    }

    @Test
    void reachAccessAndProtectionAreDecidedBeforeAnythingRunsAndARefusalReportsNothing() throws Exception {
        String guarded = TABLE.substring(0, TABLE.length() - 1) + ",\"access\":{\"permission\":\"guild.member\",\"region\":\"story:hall\"}}";
        AtomicBoolean inside = new AtomicBoolean();
        List<String> regionsAsked = new ArrayList<>();
        // A misbehaving plugin reopening a refused click at MONITOR, before Content observes it: nothing can approve it after
        // the fact.
        AtomicBoolean reopening = new AtomicBoolean();
        Listener reopen = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void entity(PlayerInteractEntityEvent event) {
                if (reopening.get()) event.setCancelled(false);
            }
            @EventHandler(priority = EventPriority.MONITOR) public void block(PlayerInteractEvent event) {
                if (reopening.get()) event.setUseInteractedBlock(Event.Result.ALLOW);
            }
        };
        server.getPluginManager().registerEvents(reopen, plugin);
        try (Harness h = new Harness(plan(guarded))) {
            ContentFurnitureInstance table = placed(h, 2, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            h.furniture.interactions().bindRegions((region, position) -> {
                regionsAsked.add(region.kind() + "/" + region.key() + " " + position.x() + " " + position.y() + " " + position.z());
                return inside.get();
            });
            PlayerMock visitor = visitor(2, 2);

            // Access: the real player's permission, then the region the player stands in.
            use(visitor, hitbox(table), EquipmentSlot.HAND);
            assertTrue(seen.isEmpty(), "no permission");
            assertTrue(admit(h, visitor, table).detail().contains("permission guild.member"));
            visitor.addAttachment(plugin, "guild.member", true);
            h.tick();
            use(visitor, hitbox(table), EquipmentSlot.HAND);
            assertTrue(seen.isEmpty(), "outside the region");
            assertTrue(regionsAsked.contains("theatron:region/story:hall 2 64 4"), regionsAsked.toString());
            assertTrue(admit(h, visitor, table).detail().contains("outside the region story:hall"));
            h.furniture.interactions().bindRegions(null);
            assertTrue(admit(h, visitor, table).detail().contains("Regions is not available"), "no Regions, no access");
            h.furniture.interactions().bindRegions((region, position) -> { throw new IllegalStateException("unknown region"); });
            assertEquals(AbilityOutcome.DENIED, admit(h, visitor, table).outcome());
            h.furniture.interactions().bindRegions((region, position) -> inside.get());
            inside.set(true);

            // Reach, measured from the eyes to the part clicked, and spectators.
            PlayerMock far = visitor(2, 12);
            far.addAttachment(plugin, "guild.member", true);
            assertTrue(use(far, hitbox(table), EquipmentSlot.HAND).isCancelled(), "a refused click is denied");
            assertTrue(useBarrier(far, block(at(3, 64, 2)), EquipmentSlot.HAND).useInteractedBlock() == Event.Result.DENY);
            assertTrue(admit(h, far, table).detail().contains("out of reach"));
            PlayerMock spectator = visitor(2, 2);
            spectator.addAttachment(plugin, "guild.member", true);
            spectator.setGameMode(GameMode.SPECTATOR);
            assertTrue(use(spectator, hitbox(table), EquipmentSlot.HAND).isCancelled());
            assertEquals(AbilityOutcome.DENIED, admit(h, spectator, table).outcome());
            assertTrue(seen.isEmpty());

            // Protection before Content: its denial stands, Content changes nothing and reports nothing.
            AtomicBoolean earlyDeny = new AtomicBoolean(true);
            Listener early = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void entity(PlayerInteractEntityEvent event) {
                    if (earlyDeny.get()) event.setCancelled(true);
                }
                @EventHandler(priority = EventPriority.HIGH) public void block(PlayerInteractEvent event) {
                    if (earlyDeny.get()) event.setUseInteractedBlock(Event.Result.DENY);
                }
            };
            server.getPluginManager().registerEvents(early, plugin);
            reopening.set(true);
            use(visitor, hitbox(table), EquipmentSlot.HAND);
            useBarrier(visitor, block(at(3, 64, 2)), EquipmentSlot.HAND);
            assertTrue(seen.isEmpty(), "protection's denial is final, even reopened at MONITOR");
            earlyDeny.set(false);
            // Content's own refusal (out of reach) is final too, reopened or not.
            assertFalse(use(far, hitbox(table), EquipmentSlot.HAND).isCancelled(), "reopened by the misbehaving plugin");
            assertNotEquals(Event.Result.DENY, useBarrier(far, block(at(3, 64, 2)), EquipmentSlot.HAND).useInteractedBlock());
            assertTrue(seen.isEmpty());
            reopening.set(false);

            // Protection after Content's decision (a later HIGHEST): the click still refused, still nothing reported.
            Listener late = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void entity(PlayerInteractEntityEvent event) { event.setCancelled(true); }
                @EventHandler(priority = EventPriority.HIGHEST) public void block(PlayerInteractEvent event) {
                    event.setUseInteractedBlock(Event.Result.DENY);
                }
            };
            server.getPluginManager().registerEvents(late, plugin);
            h.tick();
            use(visitor, hitbox(table), EquipmentSlot.HAND);
            useBarrier(visitor, block(at(3, 64, 2)), EquipmentSlot.HAND);
            assertTrue(seen.isEmpty());
            HandlerList.unregisterAll(late);
            HandlerList.unregisterAll(early);

            // Everything met: admitted once.
            h.tick();
            use(visitor, hitbox(table), EquipmentSlot.HAND);
            assertEquals(1, seen.size());
        } finally {
            HandlerList.unregisterAll(reopen);
        }
    }

    @Test
    void aRightClickOnAnOwnedBarrierIsItsUseUnlessTheSneakingPlayerHoldsAnItemWhichPlacesAgainstIt() throws Exception {
        try (Harness h = new Harness(mixed(TABLE))) {
            ContentFurnitureInstance table = placed(h, 2, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            PlayerMock visitor = visitor(2, 2);

            // Holding a custom block, then furniture, standing: the furniture is used and nothing is placed against it.
            visitor.getInventory().setItemInMainHand(h.stack(MARBLE, 2));
            PlayerInteractEvent blockInHand = useBarrier(visitor, block(at(2, 64, 2)), EquipmentSlot.HAND);
            assertEquals(Event.Result.DENY, blockInHand.useItemInHand());
            for (int tick = 0; tick < 5; tick++) h.tick();
            visitor.getInventory().setItemInMainHand(h.stack(2));
            useBarrier(visitor, block(at(3, 64, 2)), EquipmentSlot.HAND);
            for (int tick = 0; tick < 5; tick++) h.tick();
            assertEquals(2, seen.size());
            assertEquals(List.of(table), h.furniture.cachedRecords());
            assertEquals(Material.AIR, block(at(2, 65, 2)).getType());
            assertEquals(Material.AIR, block(at(3, 65, 2)).getType());
            assertEquals(2, visitor.getInventory().getItemInMainHand().getAmount());

            // Sneaking with an item in hand: a block placed against the barrier, as against any block; no interaction.
            visitor.setSneaking(true);
            visitor.getInventory().setItemInMainHand(h.stack(MARBLE, 2));
            useBarrier(visitor, block(at(2, 64, 2)), EquipmentSlot.HAND);
            for (int tick = 0; tick < 5; tick++) h.tick();
            assertTrue(h.blocks.governed(block(at(2, 65, 2))).isPresent(), "the custom block stands on the barrier");
            visitor.getInventory().setItemInMainHand(h.stack(2));
            useBarrier(visitor, block(at(3, 64, 2)), EquipmentSlot.HAND);
            for (int tick = 0; tick < 5; tick++) h.tick();
            assertEquals(2, seen.size());
            assertEquals(2, h.furniture.cachedRecords().size(), "a second table placed on top");
            assertTrue(h.furniture.at(at(3, 65, 2)).isPresent());
        }
    }

    @Test
    void suspendedConflictedRemovedAndRetiredInstancesRefuseAndReadAsEmpty() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            ContentFurnitureInstance table = placed(h, 2, 2);
            ContentFurnitureInstance other = placed(h, 20, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            PlayerMock visitor = visitor(2, 2);
            Entity hitbox = hitbox(table);

            // Suspended: its chunk's entities unloaded.
            call(new EntitiesUnloadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            assertTrue(use(visitor, hitbox, EquipmentSlot.HAND).isCancelled());
            assertTrue(h.furniture.events().byInstance(table.instanceId()).isEmpty());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, admit(h, visitor, table).outcome());
            assertTrue(h.furniture.events().byInstance(other.instanceId()).isPresent(), "another chunk's furniture is untouched");
            call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            h.tick();
            use(visitor, hitbox, EquipmentSlot.HAND);
            assertEquals(1, seen.size(), "usable again once compared");

            // Conflicted: a barrier taken by a change Content refused and another plugin reopened.
            block(at(3, 64, 2)).setType(Material.AIR);
            h.furniture.reopened("a test change", List.of(block(at(3, 64, 2))));
            h.tick();
            assertTrue(h.furniture.reconciliation().conflicted(table.instanceId()));
            h.tick();
            assertTrue(use(visitor, hitbox, EquipmentSlot.HAND).isCancelled());
            assertTrue(h.furniture.events().at(at(2, 64, 2)).isEmpty());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, admit(h, visitor, table).outcome());

            // Removed: nothing left to use.
            PlayerMock owner = visitor(20, 2);
            Entity otherHitbox = hitbox(other);
            attack(owner, otherHitbox);
            h.tick();
            h.settle();
            assertTrue(h.furniture.events().byInstance(other.instanceId()).isEmpty());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, admit(h, owner, other).outcome());
            assertEquals(1, seen.size());
        }
        try (Harness h = new Harness(plan(CHAIR), root.resolve("retired"))) {
            // The first harness's furniture still stands in this world: a free spot.
            ContentFurnitureInstance chair = placed(h, 10, 10);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            // A plan that no longer has the Item as furniture: read as empty, and no interaction.
            h.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertTrue(h.furniture.events().byInstance(chair.instanceId()).isEmpty());
            assertTrue(use(visitor(10, 10), hitbox(chair), EquipmentSlot.HAND).isCancelled());
            assertTrue(admit(h, visitor(10, 10), chair).detail().contains("no longer furniture"));
            assertTrue(seen.isEmpty());
        }
    }

    // ---- Occurrences and subscriptions.

    @Test
    void occurrencesComeOnlyFromCommitsAndStopWithTheirSubscriptionTheirGenerationAndTheProvider() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            List<Occurrence> placedSeen = subscribe(h, Kind.PLACED);
            List<Occurrence> removedSeen = subscribe(h, Kind.REMOVED);
            List<Occurrence> interactedSeen = subscribe(h, Kind.INTERACTED);
            // A failing callback stops no other.
            h.furniture.events().subscribe(Kind.PLACED, ITEM, occurrence -> { throw new IllegalStateException("broken observer"); });
            List<Occurrence> foreign = new ArrayList<>();
            h.furniture.events().subscribe(Kind.PLACED, new RuntimeResourceReference("theatron:item", "theatron:other"), foreign::add);
            PlayerMock builder = builder(h.stack(3));

            // A placement protection refuses commits nothing and reports nothing.
            Listener denyPlace = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(BlockPlaceEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(denyPlace, plugin);
            click(builder, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            HandlerList.unregisterAll(denyPlace);
            assertTrue(h.furniture.cachedRecords().isEmpty());
            assertTrue(placedSeen.isEmpty());

            click(builder, block(at(2, 63, 2)), BlockFace.UP);
            h.settle();
            ContentFurnitureInstance chair = h.furniture.at(at(2, 64, 2)).orElseThrow();
            assertEquals(1, placedSeen.size(), "one PLACED per committed placement");
            assertEquals(chair.instanceId(), placedSeen.get(0).furniture().instanceId());
            assertEquals(Optional.of(builder.getUniqueId()), placedSeen.get(0).playerId());
            assertTrue(foreign.isEmpty(), "a subscription names one Item");

            // A removal protection refuses changes nothing and reports nothing.
            PlayerMock visitor = visitor(2, 2);
            Listener denyBreak = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(BlockBreakEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(denyBreak, plugin);
            attack(visitor, hitbox(chair));
            h.tick();
            h.settle();
            HandlerList.unregisterAll(denyBreak);
            assertTrue(h.furniture.at(at(2, 64, 2)).isPresent());
            assertTrue(removedSeen.isEmpty());

            // The generation replaced between Content's decision and its commit: the click admitted nothing.
            ContentPlan current = h.active.snapshot();
            Listener republish = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void on(PlayerInteractEntityEvent event) { h.active.activate(current); }
            };
            server.getPluginManager().registerEvents(republish, plugin);
            use(visitor, hitbox(chair), EquipmentSlot.HAND);
            HandlerList.unregisterAll(republish);
            assertTrue(interactedSeen.isEmpty());
            h.tick();
            use(visitor, hitbox(chair), EquipmentSlot.HAND);
            assertEquals(1, interactedSeen.size());

            // A subscription closed receives nothing more; the others still do.
            List<Occurrence> closed = new ArrayList<>();
            Registration registration = h.furniture.events().subscribe(Kind.INTERACTED, ITEM, closed::add);
            int live = h.furniture.events().subscriptions();
            registration.close();
            assertEquals(live - 1, h.furniture.events().subscriptions());
            h.tick();
            use(visitor, hitbox(chair), EquipmentSlot.HAND);
            assertTrue(closed.isEmpty());
            assertEquals(2, interactedSeen.size());

            attack(visitor, hitbox(chair));
            h.tick();
            h.settle();
            assertEquals(1, removedSeen.size(), "one REMOVED per committed removal");
            assertEquals(Optional.of(visitor.getUniqueId()), removedSeen.get(0).playerId());
            assertEquals(chair.instanceId(), removedSeen.get(0).furniture().instanceId());

            // Content stops: every subscription cleared, new ones and requests refused.
            h.stop();
            assertEquals(0, h.furniture.events().subscriptions());
            assertThrows(IllegalStateException.class, () -> h.furniture.events().subscribe(Kind.PLACED, ITEM, occurrence -> {}));
            assertEquals(AbilityOutcome.CANCELLED, admit(h, visitor, chair).outcome());
        }
    }

    @Test
    void subscriptionsAreBoundedAndNameAnItem() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            for (int index = 0; index < ContentFurnitureEvents.MAX_SUBSCRIPTIONS; index++) {
                h.furniture.events().subscribe(Kind.INTERACTED, ITEM, occurrence -> {});
            }
            assertThrows(IllegalStateException.class, () -> h.furniture.events().subscribe(Kind.INTERACTED, ITEM, occurrence -> {}));
            assertThrows(IllegalArgumentException.class, () -> h.furniture.events().subscribe(Kind.INTERACTED,
                new RuntimeResourceReference("theatron:quest", KEY), occurrence -> {}));
        }
    }

    // ---- Extension requests.

    @Test
    void anExtensionRequestIsAdmittedOnlyThroughARealProtectionPreflightAndOncePerTick() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            ContentFurnitureInstance chair = placed(h, 2, 2);
            List<Occurrence> seen = subscribe(h, Kind.INTERACTED);
            PlayerMock visitor = visitor(2, 2);
            visitor.getInventory().setItemInMainHand(h.stack(1));
            List<PlayerInteractEntityEvent> asked = new ArrayList<>();
            AtomicBoolean deny = new AtomicBoolean();
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(PlayerInteractEntityEvent event) {
                    asked.add(event);
                    if (deny.get()) event.setCancelled(true);
                }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            List<String> itemInteractions = new ArrayList<>();
            var observations = new ItemExtensionRuntime(h.active, org.bukkit.Bukkit::isPrimaryThread, () -> 0, error -> fail(error));
            observations.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, occurrence -> itemInteractions.add(occurrence.kind().name()));
            server.getPluginManager().registerEvents(observations, plugin);
            try {
                var admitted = admit(h, visitor, chair);
                assertEquals(AbilityOutcome.APPLIED, admitted.outcome(), admitted.detail());
                assertEquals(chair.instanceId(), admitted.furniture().orElseThrow().instanceId());
                assertEquals(1, asked.size(), "protection asked once, as the player, about one of its hitboxes");
                assertInstanceOf(ContentInteractionPreflight.class, asked.get(0));
                assertEquals(visitor, asked.get(0).getPlayer());
                assertEquals(hitbox(chair), asked.get(0).getRightClicked());
                assertEquals(1, seen.size());
                var interaction = seen.get(0).interaction().orElseThrow();
                assertEquals(Origin.REQUEST, interaction.origin());
                assertEquals(Hand.MAIN, interaction.hand());
                assertEquals(admitted.interactionId().orElseThrow(), interaction.interactionId());
                assertTrue(itemInteractions.isEmpty(), "a preflight is not a click: no Item observes it");

                // At most once: a second request in the tick is that interaction, with no second preflight or occurrence.
                assertEquals(admitted.interactionId(), admit(h, visitor, chair).interactionId());
                assertEquals(1, asked.size());
                assertEquals(1, seen.size());

                h.tick();
                deny.set(true);
                var refused = admit(h, visitor, chair);
                assertEquals(AbilityOutcome.DENIED, refused.outcome());
                assertTrue(refused.detail().contains("protection"));
                assertEquals(1, seen.size(), "no event on refusal");
                deny.set(false);

                assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, h.furniture.interactions().admit(new FurnitureInteractionContract.Request(
                    visitor.getUniqueId(), chair.instanceId(), new RuntimeResourceReference("theatron:item", "theatron:other")))
                    .getCompletion().toCompletableFuture().join().outcome());
                assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, h.furniture.interactions().admit(new FurnitureInteractionContract.Request(
                    visitor.getUniqueId(), UUID.randomUUID(), ITEM)).getCompletion().toCompletableFuture().join().outcome());
                assertEquals(AbilityOutcome.STALE, h.furniture.interactions().admit(new FurnitureInteractionContract.Request(
                    UUID.randomUUID(), chair.instanceId(), ITEM)).getCompletion().toCompletableFuture().join().outcome());
                assertEquals(1, seen.size());

                // A real click, for contrast, is observed by the held Item as a click.
                h.tick();
                use(visitor, hitbox(chair), EquipmentSlot.HAND);
                assertEquals(2, seen.size());
                assertEquals(List.of("INTERACT"), itemInteractions);
            } finally {
                HandlerList.unregisterAll(protection);
                HandlerList.unregisterAll(observations);
                observations.close();
            }
        }
    }

    // ---- Fixtures.

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    /** The furniture Item beside a custom block Item, {@link #MARBLE}, in one plan. */
    private static ContentPlan mixed(String config) throws Exception {
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(config)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.item(MARBLE,
                "[{\"id\":\"theatron:block\",\"version\":1,\"config\":" + ContentBlockProfileContractTest.STONE + "}]"))));
    }

    /** Placed by a builder looking north (the furniture faces south), committed and durable. */
    private ContentFurnitureInstance placed(Harness h, int x, int z) {
        PlayerMock builder = builder(h.stack(1));
        assertEquals(ContentFurnitureRuntime.Placement.RESERVED, h.furniture.place(builder, EquipmentSlot.HAND,
            builder.getInventory().getItemInMainHand(), solid(x, 63, z, Material.STONE), BlockFace.UP), "placing at " + x + " " + z);
        h.settle();
        // A tick whose budget an earlier commit spent leaves this one to the next.
        for (int tick = 0; tick < 5 && h.furniture.at(at(x, 64, z)).filter(record ->
            record.status() == ContentFurnitureInstance.Status.COMMITTED).isEmpty(); tick++) h.tick();
        ContentFurnitureInstance instance = h.furniture.at(at(x, 64, z)).orElseThrow();
        assertEquals(ContentFurnitureInstance.Status.COMMITTED, instance.status());
        assertTrue(h.furniture.usable(instance.instanceId()));
        return instance;
    }

    private List<Occurrence> subscribe(Harness h, Kind kind) {
        List<Occurrence> seen = new ArrayList<>();
        h.furniture.events().subscribe(kind, ITEM, seen::add);
        return seen;
    }

    private FurnitureInteractionContract.Admitted admit(Harness h, Player player, ContentFurnitureInstance instance) {
        // Admission completes inside the call: this future is already done.
        return h.furniture.interactions().admit(new FurnitureInteractionContract.Request(player.getUniqueId(), instance.instanceId(), ITEM))
            .getCompletion().toCompletableFuture().join();
    }

    private Entity hitbox(ContentFurnitureInstance instance) { return world.getEntity(instance.entities().get(1)); }

    private PlayerMock builder(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 8.5, 100, 8.5, 180, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    /** Standing two cells south of the anchor, facing it: within reach of every part. */
    private PlayerMock visitor(int x, int z) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, x + 0.5, 64, z + 2.5, 180, 0));
        return player;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND));
    }

    private PlayerInteractEvent useBarrier(Player player, Block barrier, EquipmentSlot hand) {
        ItemStack held = hand == EquipmentSlot.HAND ? player.getInventory().getItemInMainHand() : player.getInventory().getItemInOffHand();
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, held, barrier, BlockFace.UP, hand));
    }

    private PlayerInteractEntityEvent use(Player player, Entity target, EquipmentSlot hand) {
        return call(new PlayerInteractEntityEvent(player, target, hand));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Both runtimes, their journals on a queue of disk work and later ticks on the server's scheduler. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final ContentFurnitureRuntime furniture;
        final List<Listener> listeners = new ArrayList<>();
        private boolean stopped;

        Harness(ContentPlan plan) { this(plan, root); }

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER);
            blocks.share(furniture);
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
            blocks.start();
            settle();
            furniture.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(int amount) { return stack(KEY, amount); }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
        }

        @Override public void close() { stop(); }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(plugin, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(plugin, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
