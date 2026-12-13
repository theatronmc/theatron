package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Hand;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureEventsContract.StateChange;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.content.FurnitureSeatContract;
import com.apeyron.theatron.api.content.FurnitureStorageContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentFurnitureStates.Outcome;
import com.apeyron.theatron.module.content.ContentFurnitureStates.Use;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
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
import org.bukkit.event.entity.EntityDismountEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Furniture states on actual world cells: a click taking the transition out of the instance's current state, its record and
 * journal snapshot before its {@code STATE_CHANGED}, a transition's permission, a stale, reentrant or unsaved click changing
 * nothing, each state switching interaction, seats and storage (entering one that closes them releases the seat and the view),
 * one click doing everything (the transition, then the storage, then a standing seat, each where the new state allows it, taken
 * back with the state when its write fails), and a graceful restart, a changed profile and a retired one never moving an
 * instance to another initial state. Disk and later ticks are queues the test drives, so no future is joined before the tick
 * that completes it ran.
 */
final class ContentFurnitureStatesTest {
    private static final String LAMP_KEY = "theatron:lamp";
    private static final String LANTERN_KEY = "theatron:lantern";
    private static final String CHEST_KEY = "theatron:chest";
    private static final String BENCH_KEY = "theatron:bench";
    private static final String CABINET_KEY = "theatron:cabinet";
    private static final String FOLDING_KEY = "theatron:folding_chair";
    private static final String PLAIN_BENCH_KEY = "theatron:plain_bench";
    private static final String KEY_PERMISSION = "furniture.key";
    private static final String ANCHOR = "{\"x\":0,\"y\":0,\"z\":0}";
    private static final String SEAT = "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}";
    /** Block-sized: its anchor a barrier around one hitbox, as a real client clicks it. */
    private static final String BOX = ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "]", "[" + ANCHOR + "]",
        "[" + ContentFurnitureProfileContractTest.HITBOX + "]");
    private static final String OFF = state("lamp:off", true, true, true);
    private static final String ON = state("lamp:on", true, true, true);
    private static final String BROKEN = state("lamp:broken", true, true, true);
    /** Off and on, any click switching it. */
    private static final String LAMP = stateful(BOX, "lamp:off", List.of(OFF, ON),
        List.of(transition("lamp:off", "lamp:on", null), transition("lamp:on", "lamp:off", null)));
    private static final List<String> LOCK = List.of(state("lock:open", true, true, true), state("lock:locked", false, false, false));
    private static final List<String> KEYED = List.of(transition("lock:open", "lock:locked", KEY_PERMISSION),
        transition("lock:locked", "lock:open", KEY_PERMISSION));
    /** One row of storage, locked and unlocked with a key. */
    private static final String CHEST = stateful(with(BOX, "storage", "{\"rows\":1}"), "lock:open", LOCK, KEYED);
    /** A seat and one row of storage, locked and unlocked with a key. */
    private static final String BENCH = stateful(with(with(BOX, "seats", "[" + SEAT + "]"), "storage", "{\"rows\":1}"), "lock:open", LOCK,
        KEYED);
    /** One row of storage, open only while the cabinet is. */
    private static final String CABINET = stateful(with(BOX, "storage", "{\"rows\":1}"), "cabinet:closed",
        List.of(state("cabinet:closed", true, true, false), state("cabinet:open", true, true, true)),
        List.of(transition("cabinet:closed", "cabinet:open", null), transition("cabinet:open", "cabinet:closed", null)));
    /** A seat offered only while the chair is unfolded. */
    private static final String FOLDING = stateful(with(BOX, "seats", "[" + SEAT + "]"), "chair:folded",
        List.of(state("chair:folded", true, false, true), state("chair:unfolded", true, true, true)),
        List.of(transition("chair:folded", "chair:unfolded", null), transition("chair:unfolded", "chair:folded", null)));
    /** A seat and storage without states: the rule seats and storage always had. */
    private static final String PLAIN_BENCH = with(with(BOX, "seats", "[" + SEAT + "]"), "storage", "{\"rows\":1}");
    private static final Logger LOGGER = Logger.getLogger("content-furniture-states-test");

    @TempDir Path root;
    private ServerMock server;
    private WorldMock world;
    private int harnesses;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("states");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Transitions, the journal, the occurrence.

    @Test
    void aClickTakesTheTransitionOutOfTheCurrentStateAndItsOccurrenceComesOnlyOnceTheJournalHoldsIt() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance lamp = placed(h, 2, 2, LAMP_KEY);
            UUID id = lamp.instanceId();
            assertEquals(Optional.of("lamp:off"), lamp.state(), "placed in its profile's initial state, recorded");
            assertEquals(0, lamp.stateRevision());
            assertEquals("lamp:off", onDisk(h, lamp));
            List<Occurrence> changes = new ArrayList<>();
            List<Occurrence> interactions = new ArrayList<>();
            h.furniture.events().subscribe(Kind.STATE_CHANGED, ref(LAMP_KEY), changes::add);
            h.furniture.events().subscribe(Kind.INTERACTED, ref(LAMP_KEY), interactions::add);
            PlayerMock ann = visitor(2, 2);

            useBarrier(ann, barrier(lamp));
            ContentFurnitureInstance on = h.furniture.instance(id).orElseThrow();
            assertEquals(Optional.of("lamp:on"), on.state());
            assertEquals(1, on.stateRevision());
            assertTrue(h.furniture.states().changing(id));
            assertEquals("lamp:off", onDisk(h, lamp), "not durable yet");
            assertTrue(changes.isEmpty(), "nothing is reported before the journal holds it");
            assertEquals(1, interactions.size());
            assertEquals(0, interactions.get(0).furniture().stateRevision(), "the click happened in the state it left");
            assertEquals(Optional.of("lamp:off"), interactions.get(0).interaction().orElseThrow().state(), "and names it");
            h.settle();
            assertEquals("lamp:on", onDisk(h, lamp));
            assertFalse(h.furniture.states().changing(id));
            assertEquals(1, changes.size());
            Occurrence changed = changes.get(0);
            assertEquals(ann.getUniqueId(), changed.playerId().orElseThrow());
            assertEquals(1, changed.furniture().stateRevision());
            StateChange detail = changed.stateChange().orElseThrow();
            assertEquals("lamp:off", detail.from());
            assertEquals("lamp:on", detail.to());
            assertEquals(interactions.get(0).interaction().orElseThrow().interactionId(), detail.interactionId(), "one click, one id");
            assertEquals(1, h.furniture.events().byInstance(id).orElseThrow().stateRevision(), "reads report the new revision");

            // Sneaking takes the transition too.
            h.tick();
            ann.setSneaking(true);
            useBarrier(ann, barrier(lamp));
            h.settle();
            assertEquals(Optional.of("lamp:off"), h.furniture.instance(id).orElseThrow().state());
            assertEquals(2, h.furniture.instance(id).orElseThrow().stateRevision());
            // Both hands on the hitbox in one tick are one click: one change.
            h.tick();
            ann.setSneaking(false);
            call(new PlayerInteractEntityEvent(ann, hitbox(lamp), EquipmentSlot.HAND));
            call(new PlayerInteractEntityEvent(ann, hitbox(lamp), EquipmentSlot.OFF_HAND));
            h.settle();
            assertEquals(Optional.of("lamp:on"), h.furniture.instance(id).orElseThrow().state());
            assertEquals(3, h.furniture.instance(id).orElseThrow().stateRevision());
            assertEquals(3, changes.size());
            assertEquals(List.of(Outcome.CHANGED, Outcome.CHANGED, Outcome.CHANGED), h.outcomes.get(id));
        }
    }

    @Test
    void aTransitionNamingAPermissionIsRefusedWithoutItAndTheStorageStillFollowsTheStateTheClickLeftItIn() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance chest = placed(h, 2, 2, CHEST_KEY);
            UUID id = chest.instanceId();
            List<Occurrence> changes = new ArrayList<>();
            h.furniture.events().subscribe(Kind.STATE_CHANGED, ref(CHEST_KEY), changes::add);
            PlayerMock ann = visitor(2, 2);

            // Without the key the transition is refused and the player told; the chest stays open, so the click opens its storage.
            ann.setSneaking(true);
            useBarrier(ann, barrier(chest));
            assertTrue(plain(ann.nextActionBar()).contains("cannot change"));
            h.settle();
            assertEquals(chest, h.furniture.instance(id).orElseThrow(), "no state changed, not even the revision");
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow(), "the storage follows the current state");
            assertEquals(1, h.furniture.storage().open());
            assertTrue(changes.isEmpty());
            assertEquals(List.of(Outcome.DENIED), h.outcomes.get(id));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // With the key, the click locks it, and the locked state keeps its storage closed: nothing opens.
            ann.addAttachment(h.owner, KEY_PERMISSION, true);
            h.tick();
            useBarrier(ann, barrier(chest));
            h.settle();
            assertEquals(Optional.of("lock:locked"), state(h, chest));
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            assertEquals(1, changes.size());

            // Locked: refused without the key, told, nothing opens; with it, a standing click unlocks it and opens the storage at once.
            h.tick();
            PlayerMock bea = visitor(2, 2);
            useBarrier(bea, barrier(chest));
            assertTrue(plain(bea.nextActionBar()).contains("cannot change"));
            h.settle();
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            ann.setSneaking(false);
            useBarrier(ann, barrier(chest));
            h.settle();
            assertEquals(Optional.of("lock:open"), state(h, chest));
            assertEquals(2, h.furniture.instance(id).orElseThrow().stateRevision());
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow(), "unlocked and opened by one click");
            assertEquals(2, changes.size());
        }
    }

    @Test
    void aStaleOrReentrantClickChangesNothingAndAChangeThatCannotBeSavedIsTakenBack() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance lamp = placed(h, 2, 2, LAMP_KEY);
            UUID id = lamp.instanceId();
            List<Occurrence> changes = new ArrayList<>();
            h.furniture.events().subscribe(Kind.STATE_CHANGED, ref(LAMP_KEY), changes::add);
            PlayerMock ann = visitor(2, 2);
            PlayerMock bea = visitor(2, 2);

            // Reentrant: Bea clicks while Ann's change is still on its way to disk.
            useBarrier(ann, barrier(lamp));
            useBarrier(bea, barrier(lamp));
            assertEquals(List.of(Outcome.CHANGED, Outcome.BUSY), h.outcomes.get(id));
            assertEquals(1, h.furniture.instance(id).orElseThrow().stateRevision());
            h.settle();
            assertEquals(1, changes.size(), "one change, one occurrence");
            assertEquals("lamp:on", onDisk(h, lamp));

            // Stale: a click decided against the record the lamp had before that change.
            h.furniture.states().admitted(new ContentFurnitureInteractions.Admission(UUID.randomUUID(), lamp, bea.getUniqueId(),
                Origin.BARRIER, Hand.MAIN, false));
            h.settle();
            assertEquals(Outcome.STALE, last(h, id));
            assertEquals(Optional.of("lamp:on"), h.furniture.instance(id).orElseThrow().state());
            assertEquals(1, changes.size());

            // An Extension's request is an interaction, never a click: it changes no state.
            h.tick();
            FurnitureInteractionContract.Admitted requested = now(h.furniture.interactions().admit(
                new FurnitureInteractionContract.Request(bea.getUniqueId(), id, ref(LAMP_KEY))));
            assertEquals(AbilityOutcome.APPLIED, requested.outcome(), requested.detail());
            h.settle();
            assertEquals(1, h.furniture.instance(id).orElseThrow().stateRevision());

            // A write that spends its attempts: the change is taken back, its player told, nothing reported.
            h.failWrites = true;
            h.tick();
            useBarrier(ann, barrier(lamp));
            assertEquals(Optional.of("lamp:off"), h.furniture.instance(id).orElseThrow().state(), "in memory at once");
            h.settle();
            ContentFurnitureInstance back = h.furniture.instance(id).orElseThrow();
            assertEquals(Optional.of("lamp:on"), back.state());
            assertEquals(1, back.stateRevision());
            assertTrue(plain(ann.nextActionBar()).contains("could not be saved"));
            assertEquals(Outcome.REVERTED, last(h, id));
            assertEquals(1, changes.size());
            assertEquals("failing", h.furniture.health().state());
            // While its chunk cannot be saved no change is made at all.
            h.tick();
            useBarrier(bea, barrier(lamp));
            assertTrue(plain(bea.nextActionBar()).contains("could not be saved"));
            assertEquals(Outcome.UNAVAILABLE, last(h, id));
            assertEquals(1, h.furniture.instance(id).orElseThrow().stateRevision());

            // The disk comes back: the timer writes the chunk as memory holds it, and a click changes the state again.
            h.failWrites = false;
            server.getScheduler().performTicks(ContentBlockRuntime.RETRY_TICKS + 1);
            h.settle();
            assertEquals("ready", h.furniture.health().state());
            assertEquals("lamp:on", onDisk(h, lamp));
            h.tick();
            useBarrier(ann, barrier(lamp));
            h.settle();
            assertEquals("lamp:off", onDisk(h, lamp));
            assertEquals(2, h.furniture.instance(id).orElseThrow().stateRevision());
            assertEquals(2, changes.size());
        }
    }

    @Test
    void theNewStateOpensStorageAndSeatsAtOnceAndAWriteThatFailsTakesItBackWithWhatItOpened() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance cabinet = placed(h, 2, 2, CABINET_KEY);
            ContentFurnitureInstance chair = placed(h, 6, 2, FOLDING_KEY);
            UUID id = cabinet.instanceId();
            PlayerMock ann = visitor(2, 2);
            PlayerMock bea = visitor(2, 2);

            // Optimistic: the click opens the cabinet in memory and reserves its storage under that state before the journal holds it.
            useBarrier(ann, barrier(cabinet));
            assertTrue(h.furniture.states().changing(id));
            assertEquals("cabinet:closed", onDisk(h, cabinet));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow(), "reserved under the new state");
            // Reentrant: Bea's click changes no state; her storage follows the state the cabinet is in now, which Ann holds.
            useBarrier(bea, barrier(cabinet));
            assertEquals(Outcome.BUSY, last(h, id));
            assertTrue(plain(bea.nextActionBar()).contains("Someone else"));
            h.settle();
            assertEquals("cabinet:open", onDisk(h, cabinet));
            assertEquals(1, h.furniture.storage().open(), "Ann's view, once its marker was on disk");
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            // Stale: a click decided against the record the cabinet had before: no state, no storage, no seat.
            h.tick();
            h.furniture.states().admitted(new ContentFurnitureInteractions.Admission(UUID.randomUUID(), cabinet, bea.getUniqueId(),
                Origin.BARRIER, Hand.MAIN, false));
            h.settle();
            assertEquals(Outcome.STALE, last(h, id));
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            assertEquals(Optional.of("cabinet:open"), state(h, cabinet));
            // Closed again by Ann, durably.
            useBarrier(ann, barrier(cabinet));
            h.settle();
            assertEquals("cabinet:closed", onDisk(h, cabinet));

            // A write that spends its attempts: the cabinet is closed again, and the view its opening reserved is released with it.
            h.failWrites = true;
            h.tick();
            useBarrier(ann, barrier(cabinet));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow());
            h.settle();
            assertEquals(Optional.of("cabinet:closed"), state(h, cabinet));
            assertEquals(Outcome.REVERTED, last(h, id));
            assertTrue(plain(ann.nextActionBar()).contains("could not be saved"));
            assertTrue(h.furniture.storage().viewer(id).isEmpty(), "the closed state keeps its storage closed");
            assertEquals(ContentFurnitureStorage.End.STATE, h.lastEnd.get(ann.getUniqueId()));
            assertEquals(0, h.furniture.storage().open());

            // The disk comes back; then a seat mounted under an unfolded chair whose write fails is taken back with the fold.
            h.failWrites = false;
            server.getScheduler().performTicks(ContentBlockRuntime.RETRY_TICKS + 1);
            h.settle();
            assertEquals("ready", h.furniture.health().state());
            h.failWrites = true;
            PlayerMock cid = visitor(6, 2);
            useBarrier(cid, barrier(chair));
            assertEquals(Optional.of("chair:unfolded"), state(h, chair));
            server.getScheduler().performOneTick();
            assertTrue(h.furniture.seats().seated(cid.getUniqueId()), "seated before the journal answered");
            h.settle();
            assertEquals(Optional.of("chair:folded"), state(h, chair));
            assertEquals(Outcome.REVERTED, last(h, chair.instanceId()));
            h.tick();
            assertFalse(cid.isInsideVehicle());
            assertEquals(ContentFurnitureSeats.Release.STATE, h.lastRelease.get(cid.getUniqueId()));
            assertEquals(0, h.furniture.seats().held());
            h.failWrites = false;
        }
    }

    // ---- Gates.

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
    void aStateSwitchesInteractionSeatsAndStorageAndEnteringOneThatClosesThemReleasesTheSeatAndTheView() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            UUID id = bench.instanceId();
            List<Occurrence> interactions = new ArrayList<>();
            h.furniture.events().subscribe(Kind.INTERACTED, ref(BENCH_KEY), interactions::add);
            PlayerMock ann = visitor(2, 2);
            PlayerMock bea = visitor(2, 2);
            PlayerMock cid = visitor(2, 2);
            cid.addAttachment(h.owner, KEY_PERMISSION, true);

            // Open: Ann's standing click (the lock refuses her, told) opens the storage and seats her, as the open state allows.
            useBarrier(ann, barrier(bench));
            assertTrue(plain(ann.nextActionBar()).contains("cannot change"));
            h.settle();
            h.tick();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(id).orElseThrow());
            Inventory view = ann.getOpenInventory().getTopInventory();
            view.setItem(0, new ItemStack(Material.APPLE, 3));
            // Extensions ask each contract on its own: Bea's request finds the storage in use.
            assertEquals(AbilityOutcome.DENIED, now(storage(h, bea, bench)).outcome());

            // Locked with the key by a sneaking click: Ann is put down and her view closes, saved.
            h.tick();
            cid.setSneaking(true);
            useBarrier(cid, barrier(bench));
            assertEquals(Optional.of("lock:locked"), h.furniture.instance(id).orElseThrow().state());
            assertEquals(ContentFurnitureSeats.Release.STATE, h.lastRelease.get(ann.getUniqueId()));
            h.tick();
            assertFalse(ann.isInsideVehicle(), "the locked state offers no seat");
            assertEquals(ContentFurnitureStorage.End.STATE, h.lastEnd.get(ann.getUniqueId()));
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id), "what the view held was saved");
            int observed = interactions.size();

            // Locked: nothing sits, nothing opens, and Extensions observe no interaction and may request none.
            h.tick();
            PlayerMock dan = visitor(2, 2);
            useBarrier(dan, barrier(bench));
            assertTrue(plain(dan.nextActionBar()).contains("cannot change"), "a standing click on the locked bench is the state's");
            h.tick();
            assertFalse(dan.isInsideVehicle());
            assertEquals(observed, interactions.size(), "a state that switches interaction off reports no interaction");
            FurnitureInteractionContract.Admitted admitted = now(admit(h, dan, bench));
            assertEquals(AbilityOutcome.DENIED, admitted.outcome());
            assertTrue(admitted.detail().contains("refuses interaction"), admitted.detail());
            FurnitureSeatContract.Seated seated = now(seat(h, dan, bench));
            assertEquals(AbilityOutcome.DENIED, seated.outcome());
            assertTrue(seated.detail().contains("offers no seat"), seated.detail());
            FurnitureStorageContract.Opened closed = now(storage(h, dan, bench));
            assertEquals(AbilityOutcome.DENIED, closed.outcome());
            assertTrue(closed.detail().contains("storage closed"), closed.detail());
            dan.setSneaking(true);
            useBarrier(dan, barrier(bench));
            h.settle();
            assertTrue(h.furniture.storage().viewer(id).isEmpty());
            assertEquals(Optional.of("lock:locked"), h.furniture.instance(id).orElseThrow().state());

            // Unlocked with the key by Cid's standing click: open again, and the same click opens the storage and seats him.
            h.tick();
            cid.setSneaking(false);
            useBarrier(cid, barrier(bench));
            h.settle();
            assertEquals(Optional.of("lock:open"), h.furniture.instance(id).orElseThrow().state());
            assertEquals(observed, interactions.size(), "the unlocking click happened while interaction was off: not observed");
            h.tick();
            assertTrue(h.furniture.seats().seated(cid.getUniqueId()));
            assertEquals(Material.APPLE, cid.getOpenInventory().getTopInventory().getItem(0).getType(), "what the lock saved");
            dan.setSneaking(false);
            assertEquals(AbilityOutcome.APPLIED, now(admit(h, dan, bench)).outcome());
            FurnitureSeatContract.Seated taken = now(seat(h, dan, bench));
            assertEquals(AbilityOutcome.DENIED, taken.outcome(), "the one seat is Cid's");
            assertTrue(taken.detail().contains("taken"), taken.detail());
        }
    }

    @Test
    void aStateChangeCommittedAtMonitorMovesNothingInsideTheClickAndEndsTheViewBeforeThePutDown() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            PlayerMock ann = visitor(2, 2);
            PlayerMock cid = visitor(2, 2);
            cid.addAttachment(h.owner, KEY_PERMISSION, true);
            useBarrier(ann, barrier(bench));
            h.settle();
            h.tick();
            Entity seat = ann.getVehicle();
            assertTrue(seat != null && h.furniture.seats().seated(ann.getUniqueId()));
            assertEquals(1, h.furniture.storage().open());

            // Every dismount, teleport and view close from here on, and whether the click's events were still being raised.
            List<String> changes = new ArrayList<>();
            boolean[] clicking = {false};
            Listener recorder = new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void dismount(EntityDismountEvent event) { record("dismount"); }
                @EventHandler(priority = EventPriority.MONITOR) public void teleport(PlayerTeleportEvent event) { record("teleport"); }
                @EventHandler(priority = EventPriority.MONITOR) public void close(InventoryCloseEvent event) { record("close"); }
                private void record(String change) { changes.add((clicking[0] ? "inside the click: " : "") + change); }
            };
            server.getPluginManager().registerEvents(recorder, h.owner);
            h.tick();
            cid.setSneaking(true);
            clicking[0] = true;
            useBarrier(cid, barrier(bench));
            clicking[0] = false;
            assertEquals(Optional.of("lock:locked"), state(h, bench));
            assertEquals(List.of(), changes, "the lock commits at MONITOR, which only observes");
            assertEquals(seat, ann.getVehicle());
            assertEquals(1, h.furniture.storage().open(), "the view is still open");
            assertEquals(ContentFurnitureSeats.Release.STATE, h.lastRelease.get(ann.getUniqueId()), "the seat is released in memory");

            // The next tick: the view ends with its cause, then the put-down.
            h.tick();
            HandlerList.unregisterAll(recorder);
            assertEquals(List.of("close", "dismount", "teleport"), changes);
            assertEquals(ContentFurnitureStorage.End.STATE, h.lastEnd.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector(), "in front of the seat");
        }
    }

    @Test
    void aPutDownAPluginRefusesPutsThePlayerBackOnTheSeatNeverInsideTheFurniture() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            PlayerMock ann = visitor(2, 2);
            PlayerMock cid = visitor(2, 2);
            cid.addAttachment(h.owner, KEY_PERMISSION, true);
            useBarrier(ann, barrier(bench));
            h.settle();
            h.tick();
            Entity seat = ann.getVehicle();
            assertTrue(seat != null && bench.instanceId().toString().equals(ContentFurnitureRuntime.tagOf(seat)));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();

            Listener refusing = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void teleport(PlayerTeleportEvent event) {
                    if (event.getCause() == PlayerTeleportEvent.TeleportCause.PLUGIN) event.setCancelled(true);
                }
            };
            server.getPluginManager().registerEvents(refusing, h.owner);
            h.tick();
            cid.setSneaking(true);
            useBarrier(cid, barrier(bench));
            h.tick();
            HandlerList.unregisterAll(refusing);
            assertEquals(Optional.of("lock:locked"), state(h, bench));
            assertEquals(seat, ann.getVehicle(), "back on the seat she was taken off, not standing inside the bench");
            assertFalse(h.furniture.seats().seated(ann.getUniqueId()), "released all the same: the locked state offers no seat");
            assertTrue(ann.leaveVehicle(), "standing up is her own dismount");
            assertTrue(seat.getPassengers().isEmpty());
        }
    }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
    void aLogoutEndsTheViewAStateChangeEndedBeforeItsPendingPutDownRuns() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            UUID id = bench.instanceId();
            PlayerMock ann = visitor(2, 2);
            PlayerMock cid = visitor(2, 2);
            cid.addAttachment(h.owner, KEY_PERMISSION, true);
            useBarrier(ann, barrier(bench));
            h.settle();
            h.tick();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));
            ann.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.APPLE, 3));
            // Paper closes a player's open view when a plugin teleports them; MockBukkit does not.
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void teleport(PlayerTeleportEvent event) {
                    if (!event.isCancelled()) event.getPlayer().closeInventory();
                }
            }, h.owner);
            h.tick();
            cid.setSneaking(true);
            useBarrier(cid, barrier(bench));
            assertEquals(Optional.of("lock:locked"), state(h, bench));
            assertTrue(h.furniture.storage().ending(ann.getUniqueId()), "her view's end is queued, and her put-down waits for it");

            // She logs out before either ran: her view ends first, as her logout, never as a close the put-down's teleport made.
            ann.disconnect();
            assertEquals(ContentFurnitureStorage.End.LOGGED_OUT, h.lastEnd.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
            h.settle();
            assertEquals(ContentBackpackStateStore.Condition.HOLDS, h.store.condition(id), "what the view held was saved");
        }
    }

    @Test
    void aRemovalServedBeforeAStateChangesPutDownPutsThatPlayerDownOrIsRefusedWithoutASafeCell() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            // A bench on a pillar: no safe cell around its seat.
            ContentFurnitureInstance bench = placed(h, 2, 2, BENCH_KEY);
            PlayerMock ann = visitor(2, 2);
            PlayerMock cid = visitor(2, 2);
            cid.addAttachment(h.owner, KEY_PERMISSION, true);
            useBarrier(ann, barrier(bench));
            h.settle();
            h.tick();
            Entity seat = ann.getVehicle();
            assertTrue(seat != null && h.furniture.seats().seated(ann.getUniqueId()));
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            h.tick();
            cid.setSneaking(true);
            useBarrier(cid, barrier(bench));
            assertEquals(Optional.of("lock:locked"), state(h, bench));
            assertEquals(seat, ann.getVehicle(), "released in memory; her put-down has not run");

            // The removal unit, served before that put-down in the same tick, finds her still on the seat: with no safe cell, refused.
            ContentFurnitureInstance locked = h.furniture.instance(bench.instanceId()).orElseThrow();
            assertFalse(h.furniture.seats().vacate(locked));
            assertEquals(seat, ann.getVehicle());
            // Solid ground in front of the seat: the removal puts her down there itself, and her put-down finds nothing left to do.
            block(at(2, 63, 3)).setType(Material.STONE);
            assertTrue(h.furniture.seats().vacate(locked));
            assertFalse(ann.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector(), "in front of the seat");
            h.tick();
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector());
        }
    }

    // ---- One click does everything.

    @Test
    void oneClickDoesEverythingTheTransitionThenTheStorageThenAStandingSeatEachWhereTheNewStateAllows() throws Exception {
        try (Harness h = new Harness(all(), root)) {
            floor();
            ContentFurnitureInstance cabinet = placed(h, 2, 2, CABINET_KEY);
            ContentFurnitureInstance chair = placed(h, 6, 2, FOLDING_KEY);
            ContentFurnitureInstance plainBench = placed(h, 10, 2, PLAIN_BENCH_KEY);
            PlayerMock ann = visitor(2, 2);

            // A closed cabinet: the click opens it, and its storage with it (the open state allows storage).
            useBarrier(ann, barrier(cabinet));
            h.settle();
            assertEquals(Optional.of("cabinet:open"), state(h, cabinet));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(cabinet.instanceId()).orElseThrow());
            call(new InventoryCloseEvent(ann.getOpenInventory()));
            h.settle();
            // Open, the next click closes it, and the closed state opens nothing.
            h.tick();
            useBarrier(ann, barrier(cabinet));
            h.settle();
            assertEquals(Optional.of("cabinet:closed"), state(h, cabinet));
            assertTrue(h.furniture.storage().viewer(cabinet.instanceId()).isEmpty());
            // Sneaking takes the same two steps: opened, and its storage with it.
            h.tick();
            ann.setSneaking(true);
            useBarrier(ann, barrier(cabinet));
            h.settle();
            assertEquals(Optional.of("cabinet:open"), state(h, cabinet));
            assertEquals(ann.getUniqueId(), h.furniture.storage().viewer(cabinet.instanceId()).orElseThrow());

            // A folded chair offers no seat: a standing click unfolds it and seats the player, one click.
            PlayerMock bea = visitor(6, 2);
            useBarrier(bea, barrier(chair));
            h.settle();
            assertEquals(Optional.of("chair:unfolded"), state(h, chair));
            h.tick();
            assertTrue(h.furniture.seats().seated(bea.getUniqueId()), "unfolded and seated by one click");
            // A sneaking click folds it, taking the sitter off; sneaking again unfolds it and still never sits.
            PlayerMock cid = visitor(6, 2);
            cid.setSneaking(true);
            useBarrier(cid, barrier(chair));
            h.settle();
            assertEquals(Optional.of("chair:folded"), state(h, chair));
            assertEquals(ContentFurnitureSeats.Release.STATE, h.lastRelease.get(bea.getUniqueId()));
            h.tick();
            assertFalse(bea.isInsideVehicle());
            useBarrier(cid, barrier(chair));
            h.settle();
            h.tick();
            assertEquals(Optional.of("chair:unfolded"), state(h, chair));
            assertFalse(cid.isInsideVehicle(), "sneaking never sits");
            assertEquals(0, h.furniture.seats().held());

            // Without states: a standing click opens the storage and seats the player; a sneaking one opens the storage only.
            PlayerMock dan = visitor(10, 2);
            useBarrier(dan, barrier(plainBench));
            h.settle();
            h.tick();
            assertTrue(h.furniture.seats().seated(dan.getUniqueId()));
            assertEquals(dan.getUniqueId(), h.furniture.storage().viewer(plainBench.instanceId()).orElseThrow());
            call(new InventoryCloseEvent(dan.getOpenInventory()));
            h.settle();
            PlayerMock eve = visitor(10, 2);
            eve.setSneaking(true);
            useBarrier(eve, barrier(plainBench));
            h.settle();
            h.tick();
            assertEquals(eve.getUniqueId(), h.furniture.storage().viewer(plainBench.instanceId()).orElseThrow());
            assertFalse(eve.isInsideVehicle());

            // What a click asks for after its transition, from the gates of the state it leaves the instance in.
            ContentFurnitureProfile benchProfile = profile(h, BENCH_KEY);
            ContentFurnitureProfile cabinetProfile = profile(h, CABINET_KEY);
            ContentFurnitureProfile chairProfile = profile(h, FOLDING_KEY);
            ContentFurnitureInstance base = h.furniture.instance(plainBench.instanceId()).orElseThrow();
            assertUses(Set.of(Use.STORAGE, Use.SEAT), Set.of(Use.STORAGE), profile(h, PLAIN_BENCH_KEY), base, "no states");
            assertUses(Set.of(Use.SEAT), Set.of(), cabinetProfile, base.changed("cabinet:closed"));
            assertUses(Set.of(Use.STORAGE, Use.SEAT), Set.of(Use.STORAGE), cabinetProfile, base.changed("cabinet:open"));
            assertUses(Set.of(Use.STORAGE), Set.of(Use.STORAGE), chairProfile, base.changed("chair:folded"));
            assertUses(Set.of(Use.STORAGE, Use.SEAT), Set.of(Use.STORAGE), benchProfile, base.changed("lock:open"));
            assertUses(Set.of(), Set.of(), benchProfile, base.changed("lock:locked"));
            assertUses(Set.of(Use.STORAGE, Use.SEAT), Set.of(Use.STORAGE), profile(h, LAMP_KEY), base,
                "no state recorded: the profile's initial state");
            assertUses(Set.of(), Set.of(), benchProfile, base.changed("lock:gone"), "a state the profile no longer declares");
        }
    }

    // ---- Restart, changed and retired profiles.

    @Test
    void aGracefulRestartRestoresTheStateAndAChangedOrRetiredProfileNeverMovesItToAnotherInitialState() throws Exception {
        Path directory = root.resolve("restart");
        String lamp3 = stateful(BOX, "lamp:off", List.of(OFF, ON, BROKEN),
            List.of(transition("lamp:off", "lamp:on", null), transition("lamp:on", "lamp:off", null)));
        String changed = stateful(BOX, "lamp:broken", List.of(OFF, state("lamp:on", false, true, true), BROKEN),
            List.of(transition("lamp:off", "lamp:on", null), transition("lamp:on", "lamp:off", null)));
        String without = stateful(BOX, "lamp:broken", List.of(OFF, BROKEN), List.of(transition("lamp:off", "lamp:broken", null)));
        ContentFurnitureInstance lamp;
        ContentFurnitureInstance lantern;
        try (Harness first = new Harness(plan(LAMP_KEY, lamp3, LANTERN_KEY, BOX), directory)) {
            floor();
            lamp = placed(first, 2, 2, LAMP_KEY);
            lantern = placed(first, 6, 2, LANTERN_KEY);
            assertTrue(lantern.state().isEmpty(), "placed while its profile had no states");
            useBarrier(visitor(2, 2), barrier(lamp));
            first.settle();
            first.stop();
        }
        UUID id = lamp.instanceId();
        try (Harness second = new Harness(plan(LAMP_KEY, lamp3, LANTERN_KEY, LAMP), directory)) {
            settleUsable(second, lamp);
            ContentFurnitureInstance restored = second.furniture.instance(id).orElseThrow();
            assertEquals(Optional.of("lamp:on"), restored.state());
            assertEquals(1, restored.stateRevision());
            assertEquals(lamp.entities(), restored.entities(), "the same entities; nothing respawned");
            assertEquals(1, second.furniture.events().byInstance(id).orElseThrow().stateRevision());
            // An instance placed before its profile had states is in its initial state until a transition records one.
            settleUsable(second, lantern);
            assertEquals("lamp:off", ContentFurnitureStates.current(profile(second, LANTERN_KEY),
                second.furniture.instance(lantern.instanceId()).orElseThrow()).key());
            PlayerMock ann = visitor(6, 2);
            useBarrier(ann, barrier(lantern));
            second.settle();
            assertEquals(Optional.of("lamp:on"), second.furniture.instance(lantern.instanceId()).orElseThrow().state());

            // A changed profile names another initial state and switches "on" to no interaction: the lamp stays on, under its gates.
            second.active.activate(plan(LAMP_KEY, changed, LANTERN_KEY, LAMP));
            second.furniture.afterPublication();
            assertEquals(Optional.of("lamp:on"), second.furniture.instance(id).orElseThrow().state());
            second.tick();
            PlayerMock bea = visitor(2, 2);
            assertEquals(AbilityOutcome.DENIED, now(admit(second, bea, lamp)).outcome(), "the changed profile's gate applies");

            // A profile that no longer declares "on": everything off and no way out; the key is kept.
            second.active.activate(plan(LAMP_KEY, without, LANTERN_KEY, LAMP));
            second.furniture.afterPublication();
            List<Occurrence> interactions = new ArrayList<>();
            second.furniture.events().subscribe(Kind.INTERACTED, ref(LAMP_KEY), interactions::add);
            second.tick();
            useBarrier(bea, barrier(lamp));
            second.settle();
            assertEquals(Optional.of("lamp:on"), second.furniture.instance(id).orElseThrow().state());
            assertEquals(1, second.furniture.instance(id).orElseThrow().stateRevision());
            assertTrue(interactions.isEmpty());
            assertEquals(AbilityOutcome.DENIED, now(admit(second, bea, lamp)).outcome());

            // Retired, then published again: still on, and its transitions answer again.
            second.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            second.furniture.afterPublication();
            assertEquals(Optional.of("lamp:on"), second.furniture.instance(id).orElseThrow().state());
            second.active.activate(plan(LAMP_KEY, lamp3, LANTERN_KEY, LAMP));
            second.furniture.afterPublication();
            second.tick();
            useBarrier(bea, barrier(lamp));
            second.settle();
            assertEquals(Optional.of("lamp:off"), second.furniture.instance(id).orElseThrow().state());
            assertEquals(2, second.furniture.instance(id).orElseThrow().stateRevision());
            second.stop();
        }
        // Restarted under the changed profile: the recorded state, never that profile's initial one.
        try (Harness third = new Harness(plan(LAMP_KEY, changed, LANTERN_KEY, LAMP), directory)) {
            settleUsable(third, lamp);
            assertEquals(Optional.of("lamp:off"), third.furniture.instance(id).orElseThrow().state());
            assertEquals(2, third.furniture.instance(id).orElseThrow().stateRevision());
            assertEquals(Optional.of("lamp:on"), third.furniture.instance(lantern.instanceId()).orElseThrow().state());
        }
    }

    // ---- Fixtures.

    private static String state(String key, boolean interaction, boolean seats, boolean storage) {
        return "{\"key\":\"" + key + "\",\"interaction\":" + interaction + ",\"seats\":" + seats + ",\"storage\":" + storage + "}";
    }

    private static String transition(String from, String to, String permission) {
        return "{\"from\":\"" + from + "\",\"to\":\"" + to + "\"" + (permission == null ? "" : ",\"permission\":\"" + permission + "\"")
            + "}";
    }

    private static String stateful(String profile, String initial, List<String> states, List<String> transitions) {
        return with(with(with(profile, "states", "[" + String.join(",", states) + "]"), "initialState", "\"" + initial + "\""),
            "transitions", "[" + String.join(",", transitions) + "]");
    }

    private static String with(String profile, String field, String value) {
        return profile.substring(0, profile.length() - 1) + ",\"" + field + "\":" + value + "}";
    }

    /** Pairs of Item key and furniture profile, in one plan. */
    private static ContentPlan plan(String... pairs) throws Exception {
        List<com.apeyron.theatron.api.runtime.RuntimeResourceView> resources = new ArrayList<>();
        for (int index = 0; index < pairs.length; index += 2) {
            resources.add(ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(pairs[index], pairs[index + 1])));
        }
        return ContentRuntimeFixture.parse(resources);
    }

    private static ContentPlan all() throws Exception {
        return plan(LAMP_KEY, LAMP, CHEST_KEY, CHEST, BENCH_KEY, BENCH, CABINET_KEY, CABINET, FOLDING_KEY, FOLDING, PLAIN_BENCH_KEY,
            PLAIN_BENCH);
    }

    private static ContentFurnitureProfile profile(Harness h, String key) {
        return h.active.generation().plan().capability(key, ContentFurnitureProfile.class).orElseThrow();
    }

    private static void assertUses(Set<Use> standing, Set<Use> sneaking, ContentFurnitureProfile profile,
                                   ContentFurnitureInstance record) {
        assertUses(standing, sneaking, profile, record, record.state().orElse("no state"));
    }

    private static void assertUses(Set<Use> standing, Set<Use> sneaking, ContentFurnitureProfile profile,
                                   ContentFurnitureInstance record, String what) {
        assertEquals(standing, ContentFurnitureStates.uses(profile, record, false), "standing, " + what);
        assertEquals(sneaking, ContentFurnitureStates.uses(profile, record, true), "sneaking, " + what);
    }

    private static Optional<String> state(Harness h, ContentFurnitureInstance instance) {
        return h.furniture.instance(instance.instanceId()).orElseThrow().state();
    }

    private static Outcome last(Harness h, UUID id) {
        List<Outcome> seen = h.outcomes.get(id);
        return seen.get(seen.size() - 1);
    }

    /** The state the chunk's journal file holds for the instance; null when the file holds no state for it. */
    private static String onDisk(Harness h, ContentFurnitureInstance instance) throws Exception {
        Path file = h.journal.file(instance.chunk());
        if (!Files.exists(file)) return null;
        JsonObject body = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        for (JsonElement raw : body.getAsJsonArray("records")) {
            JsonObject record = raw.getAsJsonObject();
            if (record.get("instanceId").getAsString().equals(instance.instanceId().toString()))
                return record.has("state") ? record.get("state").getAsString() : null;
        }
        return null;
    }

    private void floor() {
        for (int x = 0; x <= 14; x++) for (int z = 0; z <= 14; z++) block(at(x, 63, z)).setType(Material.STONE);
    }

    private ContentFurnitureInstance placed(Harness h, int x, int z, String key) {
        PlayerMock builder = server.addPlayer();
        builder.teleport(new Location(world, 8.5, 100, 8.5, 180, 0));
        builder.getInventory().setItemInMainHand(h.stack(key, 1));
        Block support = block(at(x, 63, z));
        if (support.getType().isAir()) support.setType(Material.STONE);
        assertEquals(ContentFurnitureRuntime.Placement.RESERVED, h.furniture.place(builder, EquipmentSlot.HAND,
            builder.getInventory().getItemInMainHand(), support, BlockFace.UP), "placing at " + x + " " + z);
        h.settle();
        for (int tick = 0; tick < 5 && h.furniture.at(at(x, 64, z)).filter(record ->
            record.status() == ContentFurnitureInstance.Status.COMMITTED).isEmpty(); tick++) h.tick();
        ContentFurnitureInstance instance = h.furniture.at(at(x, 64, z)).orElseThrow();
        assertTrue(h.furniture.usable(instance.instanceId()));
        return instance;
    }

    private void settleUsable(Harness h, ContentFurnitureInstance instance) {
        for (int tick = 0; tick < 5 && !h.furniture.usable(instance.instanceId()); tick++) h.tick();
        assertTrue(h.furniture.usable(instance.instanceId()), "compared and usable");
    }

    private static RuntimeResourceReference ref(String key) { return new RuntimeResourceReference("theatron:item", key); }

    private static EffectOperation<FurnitureInteractionContract.Admitted> admit(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.interactions().admit(new FurnitureInteractionContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey())));
    }

    private static EffectOperation<FurnitureSeatContract.Seated> seat(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.seats().request(new FurnitureSeatContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey()), OptionalInt.empty()));
    }

    private static EffectOperation<FurnitureStorageContract.Opened> storage(Harness h, Player player, ContentFurnitureInstance instance) {
        return h.furniture.storage().open(new FurnitureStorageContract.Request(player.getUniqueId(), instance.instanceId(),
            ref(instance.itemKey())));
    }

    private static <T> T now(EffectOperation<T> operation) {
        CompletableFuture<T> future = operation.getCompletion().toCompletableFuture();
        assertTrue(future.isDone(), "answered inside the call");
        return future.join();
    }

    private static <T> T drive(Harness h, EffectOperation<T> operation) {
        CompletableFuture<T> future = operation.getCompletion().toCompletableFuture();
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone(), "completed within a few ticks");
        return future.join();
    }

    private static FurnitureSeatContract.Seated driveSeat(Harness h, EffectOperation<FurnitureSeatContract.Seated> operation) {
        return drive(h, operation);
    }

    private static String plain(Component component) {
        return component == null ? "" : PlainTextComponentSerializer.plainText().serialize(component);
    }

    private PlayerMock visitor(int x, int z) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, x + 0.5, 64, z + 2.5, 180, 0));
        return player;
    }

    private Block barrier(ContentFurnitureInstance instance) { return block(instance.anchor()); }

    private Entity hitbox(ContentFurnitureInstance instance) { return world.getEntity(instance.entities().get(1)); }

    private PlayerInteractEvent useBarrier(Player player, Block barrier) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Both runtimes, Content's container store and every furniture listener; journals and the store on queues the test drives. */
    private final class Harness implements AutoCloseable {
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureStates" + (++harnesses));
        final Path directory;
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedExecutor disk = new QueuedExecutor();
        final QueuedMain main = new QueuedMain(owner);
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final FileContentBackpackStateStore store;
        final ContentContainerSessions sessions = new ContentContainerSessions();
        final ContentFurnitureRuntime furniture;
        final List<Listener> listeners = new ArrayList<>();
        final Map<UUID, ContentFurnitureStorage.End> lastEnd = new HashMap<>();
        final Map<UUID, ContentFurnitureSeats.Release> lastRelease = new HashMap<>();
        final Map<UUID, List<Outcome>> outcomes = new HashMap<>();
        /** The furniture journal's writes throw while set: each spends its attempts. */
        volatile boolean failWrites;
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) {
            this.directory = directory;
            active = new ActiveContentRuntime(items, plan);
            store = new FileContentBackpackStateStore(directory.resolve("backpacks"), disk, LOGGER, () -> {});
            store.start();
            disk.runAll();
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            journal.beforeWrite(chunk -> { if (failWrites) throw new IllegalStateException("disk full"); });
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER, store, sessions);
            blocks.share(furniture);
            furniture.storage().onEnded(lastEnd::put);
            furniture.seats().onReleased(lastRelease::put);
            furniture.states().onOutcome((id, outcome) -> outcomes.computeIfAbsent(id, ignored -> new ArrayList<>()).add(outcome));
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.add(new BukkitContentFurnitureSeatListener(furniture.seats()));
            listeners.add(new BukkitContentFurnitureStorageListener(furniture.storage()));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, owner));
            blocks.start();
            settle();
            furniture.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty() || !disk.tasks.isEmpty()) {
                io.runAll();
                disk.runAll();
                main.runAll();
            }
        }

        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        /** Content's disable, in its order: listeners off, the runtimes closed, the journals and the container store drained. */
        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
            disk.runAll();
            assertTrue(store.drainForShutdown(Duration.ZERO).clean(), "the container store drained cleanly");
            disk.runAll();
            server.getScheduler().cancelTasks(owner);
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
        private final Plugin owner;

        QueuedMain(Plugin owner) { this.owner = owner; }

        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(owner, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(owner, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
