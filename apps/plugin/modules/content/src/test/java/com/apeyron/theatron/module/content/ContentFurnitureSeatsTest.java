package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentInteractionPreflight;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureSeatContract;
import com.apeyron.theatron.api.content.FurnitureSeatContract.Seated;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentFurnitureSeats.Release;
import net.kyori.adventure.text.Component;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.entity.Vehicle;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityDismountEvent;
import org.bukkit.event.entity.EntityMountEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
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

import java.lang.reflect.Method;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.logging.Logger;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Furniture seats on actual world cells: seat entities spawned with the group, one player per seat and one seat per player decided
 * at admission, the mount through the server's real mount event on a later tick, every way a seat is released, the safe ejection a
 * removal needs (refused without one), and restarts that never restore a seat as occupied. Disk and later ticks are queues the test
 * drives, so no future is joined before the tick that completes it ran.
 */
final class ContentFurnitureSeatsTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String STOOL = "theatron:stool";
    private static final String ANCHOR = "{\"x\":0,\"y\":0,\"z\":0}";
    private static final String HITBOX = ContentFurnitureProfileContractTest.HITBOX;
    private static final String SEAT = "{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}";
    /** Block-sized: its anchor is a barrier around one hitbox, with one seat half a block up facing the furniture's way. This is
     * the reference's chorus seat delivered as furniture. */
    private static final String CHAIR = seated(ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "]",
        "[" + ANCHOR + "]", "[" + HITBOX + "]"), "[" + SEAT + "]");
    /** The same chair with its seat a quarter block higher: another profile revision. */
    private static final String RAISED = CHAIR.replace("\"y\":0.5", "\"y\":0.75");
    /** Two cells along x, no barrier, one hitbox over both, a seat on each. */
    private static final String SOFA = seated(ContentFurnitureProfileContractTest.profile("cardinal",
        "[" + ANCHOR + ",{\"x\":1,\"y\":0,\"z\":0}]", "[]", "[{\"x\":0.5,\"y\":0,\"z\":0,\"width\":1,\"height\":1}]"),
        "[" + SEAT + ",{\"x\":1,\"y\":0.5,\"z\":0,\"facing\":0}]");
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-furniture-seats-test");

    @TempDir Path root;
    private ServerMock server;
    private WorldMock world;
    private int harnesses;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("seats");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- The seat entities.

    @Test
    void seatEntitiesAreOwnedTaggedMarkersSpawnedAfterTheHitboxesWithinTheHelperBudget() throws Exception {
        try (Harness h = new Harness(plan(SOFA), root)) {
            floor();
            ContentFurnitureInstance sofa = placed(h, 2, 2, 180, KEY);
            assertEquals(4, sofa.entities().size(), "its display, its hitbox and its two seats: four of the eight helpers");
            assertInstanceOf(ItemDisplay.class, world.getEntity(sofa.entities().get(0)));
            assertInstanceOf(Interaction.class, world.getEntity(sofa.entities().get(1)));
            for (int index = 0; index < 2; index++) {
                ArmorStand seat = seat(sofa, index);
                assertTrue(seat.isMarker(), "a marker has no hitbox a player could target");
                assertFalse(seat.isVisible());
                assertFalse(seat.hasGravity());
                assertTrue(seat.isInvulnerable());
                assertTrue(seat.isPersistent());
                assertEquals(sofa.instanceId().toString(), ContentFurnitureRuntime.tagOf(seat));
                assertEquals(new Location(world, 2.5 + index, 64.5, 2.5).toVector(), seat.getLocation().toVector());
                assertEquals(0, Math.floorMod(Math.round(seat.getLocation().getYaw()), 360), "facing the furniture's way, south");
            }
            // Turned with the furniture: placed by a builder looking west, it faces east and its second seat lies north of the anchor.
            ContentFurnitureInstance turned = placed(h, 2, 8, 90, KEY);
            assertEquals(6, turned.orientation());
            assertEquals(new Location(world, 2.5, 64.5, 7.5).toVector(), seat(turned, 1).getLocation().toVector());
            assertEquals(270, Math.floorMod(Math.round(seat(turned, 1).getLocation().getYaw()), 360));
            // A removal takes the seats with the rest of its group, by UUID.
            attack(visitor(2, 8), world.getEntity(turned.entities().get(1)));
            h.tick();
            assertTrue(h.furniture.at(turned.anchor()).isEmpty());
            for (UUID entity : turned.entities()) assertNull(valid(entity));
            assertEquals(2, armorStands(), "the first sofa's two seats, nothing else");
        }
    }

    // ---- Asking for a seat.

    @Test
    void aClickSeatsOnePlayerPerSeatAndOneSeatPerPlayerThroughTheServersMountEventOnALaterTick() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance other = placed(h, 6, 2, 180, KEY);
            List<EntityMountEvent> mounts = new ArrayList<>();
            Listener spy = new Listener() {
                @EventHandler(priority = EventPriority.MONITOR) public void on(EntityMountEvent event) { mounts.add(event); }
            };
            server.getPluginManager().registerEvents(spy, h.owner);
            PlayerMock ann = visitor(2, 2);
            PlayerMock bea = visitor(2, 2);
            PlayerMock cid = visitor(6, 2);

            // A real client clicks the barrier around the enclosed hitbox: that is the chair's use, and its seat is reserved at once.
            useBarrier(ann, barrier(chair));
            assertEquals(ann.getUniqueId(), h.furniture.seats().holder(chair.instanceId(), 0).orElseThrow(), "reserved at admission");
            assertFalse(ann.isInsideVehicle(), "the mount waits for a later tick, never inside the click");
            // Another player's click in the same tick finds every seat taken.
            useBarrier(bea, barrier(chair));
            assertEquals(ann.getUniqueId(), h.furniture.seats().holder(chair.instanceId(), 0).orElseThrow());
            h.tick();
            assertEquals(seat(chair, 0), ann.getVehicle());
            assertFalse(bea.isInsideVehicle());
            assertEquals(1, mounts.size(), "one real mount event, as the player, onto the seat's own entity");
            assertEquals(ann, mounts.get(0).getEntity());
            assertEquals(seat(chair, 0), mounts.get(0).getMount());
            assertFalse(mounts.get(0).isCancelled());
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));

            // One seat per player: Ann's click on the other chair is an interaction, never a second seat.
            h.tick();
            useBarrier(ann, barrier(other));
            assertTrue(h.furniture.seats().holder(other.instanceId(), 0).isEmpty());
            h.tick();
            assertEquals(seat(chair, 0), ann.getVehicle());
            // Nothing else mounts a furniture entity: another plugin's mount, or anyone's onto a display, is refused.
            assertFalse(seat(other, 0).addPassenger(cid));
            assertFalse(world.getEntity(other.entities().get(0)).addPassenger(cid));
            assertFalse(cid.isInsideVehicle());
            // Sneaking asks for no seat; standing, the same click does.
            cid.setSneaking(true);
            useBarrier(cid, barrier(other));
            assertTrue(h.furniture.seats().holder(other.instanceId(), 0).isEmpty());
            cid.setSneaking(false);
            h.tick();
            useBarrier(cid, barrier(other));
            h.tick();
            assertEquals(seat(other, 0), cid.getVehicle());
            assertEquals(2, h.furniture.seats().held());
        }
    }

    @Test
    void anExtensionsRequestIsAdmittedThroughTheInteractionPathAndCompletesOnlyWhenTheMountLands() throws Exception {
        try (Harness h = new Harness(withStool(SOFA), root)) {
            floor();
            ContentFurnitureInstance sofa = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance stool = placed(h, 6, 2, 180, STOOL);
            List<Occurrence> interacted = new ArrayList<>();
            h.furniture.events().subscribe(Kind.INTERACTED, ITEM, interacted::add);
            List<PlayerInteractEntityEvent> asked = new ArrayList<>();
            AtomicBoolean deny = new AtomicBoolean();
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(PlayerInteractEntityEvent event) {
                    asked.add(event);
                    if (deny.get()) event.setCancelled(true);
                }
            }, h.owner);
            PlayerMock ann = visitor(2, 2);

            CompletableFuture<Seated> seated = future(request(h, ann, sofa, OptionalInt.of(1)));
            assertFalse(seated.isDone(), "the request completes when the mount lands, not when it is queued");
            assertEquals(1, asked.size(), "protection asked once, through a real preflight");
            assertInstanceOf(ContentInteractionPreflight.class, asked.get(0));
            assertEquals(1, interacted.size());
            assertEquals(Origin.REQUEST, interacted.get(0).interaction().orElseThrow().origin());
            h.tick();
            Seated result = seated.join();
            assertEquals(AbilityOutcome.APPLIED, result.outcome(), result.detail());
            assertEquals(1, result.seat().getAsInt());
            assertEquals(sofa.instanceId(), result.furniture().orElseThrow().instanceId());
            assertEquals(interacted.get(0).interaction().orElseThrow().interactionId(), result.interactionId().orElseThrow());
            assertEquals(seat(sofa, 1), ann.getVehicle());

            // At most once: asked again, the answer is the same seat through the same interaction, with nothing raised again.
            h.tick();
            Seated again = now(request(h, ann, sofa, OptionalInt.empty()));
            assertEquals(result.seat(), again.seat());
            assertEquals(result.interactionId(), again.interactionId());
            assertEquals(1, asked.size());
            assertEquals(1, interacted.size());
            // One seat per player: a seat elsewhere is refused while this one is held.
            assertEquals(AbilityOutcome.DENIED, now(request(h, ann, stool, OptionalInt.empty())).outcome());

            // Refusals admit nothing and reserve nothing.
            PlayerMock bea = visitor(2, 2);
            Seated taken = now(request(h, bea, sofa, OptionalInt.of(1)));
            assertEquals(AbilityOutcome.DENIED, taken.outcome());
            assertTrue(taken.detail().contains("taken"), taken.detail());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(request(h, bea, sofa, OptionalInt.of(5))).outcome());
            Seated seatless = now(request(h, bea, stool, OptionalInt.empty()));
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, seatless.outcome());
            assertTrue(seatless.detail().contains("no seats"), seatless.detail());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.seats().request(new FurnitureSeatContract.Request(
                bea.getUniqueId(), sofa.instanceId(), new RuntimeResourceReference("theatron:item", "theatron:other"), OptionalInt.empty())))
                .outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.seats().request(new FurnitureSeatContract.Request(
                bea.getUniqueId(), UUID.randomUUID(), ITEM, OptionalInt.empty()))).outcome());
            assertEquals(AbilityOutcome.STALE, now(h.furniture.seats().request(new FurnitureSeatContract.Request(
                UUID.randomUUID(), sofa.instanceId(), ITEM, OptionalInt.empty()))).outcome());
            deny.set(true);
            Seated protectedSeat = now(request(h, bea, sofa, OptionalInt.empty()));
            assertEquals(AbilityOutcome.DENIED, protectedSeat.outcome());
            assertTrue(protectedSeat.detail().contains("protection"), protectedSeat.detail());
            assertTrue(h.furniture.seats().holder(sofa.instanceId(), 0).isEmpty());
            assertEquals(1, interacted.size(), "no interaction and no seat on a refusal");
            deny.set(false);

            // A click on furniture without seats sits no one and tells no one.
            h.tick();
            call(new PlayerInteractEntityEvent(bea, world.getEntity(stool.entities().get(1)), EquipmentSlot.HAND));
            h.tick();
            assertFalse(bea.isInsideVehicle());
            assertEquals(1, h.furniture.seats().held(), "Ann's seat only");
            // The free seat nearest the player is the one a request without a seat gets.
            h.tick();
            Seated nearest = drive(h, request(h, bea, sofa, OptionalInt.empty()));
            assertEquals(AbilityOutcome.APPLIED, nearest.outcome(), nearest.detail());
            assertEquals(0, nearest.seat().getAsInt());
            assertEquals(seat(sofa, 0), bea.getVehicle());
        }
    }

    // ---- A mount that does not happen.

    @Test
    void aMountProtectionRefusesOrThatFailsReleasesTheReservation() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            AtomicBoolean rides = new AtomicBoolean(false);
            // The rule Regions applies to a non-Vehicle mount (its RIDE state rule), as a protection listener before Content's.
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void on(EntityMountEvent event) {
                    if (!rides.get() && event.getEntity() instanceof Player && !(event.getMount() instanceof Vehicle)) event.setCancelled(true);
                }
            }, h.owner);
            PlayerMock ann = visitor(2, 2);

            CompletableFuture<Seated> refused = future(request(h, ann, chair, OptionalInt.empty()));
            assertEquals(ann.getUniqueId(), h.furniture.seats().holder(chair.instanceId(), 0).orElseThrow());
            h.tick();
            assertEquals(AbilityOutcome.DENIED, refused.join().outcome());
            assertTrue(refused.join().detail().contains("refused"), refused.join().detail());
            assertFalse(ann.isInsideVehicle());
            assertTrue(h.furniture.seats().holder(chair.instanceId(), 0).isEmpty(), "a refused mount releases the reservation");
            assertEquals(Release.REFUSED, h.lastRelease.get(ann.getUniqueId()));

            // The seat is free again: allowed, the next mount lands.
            rides.set(true);
            h.tick();
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, ann, chair, OptionalInt.empty())).outcome());
            assertTrue(ann.leaveVehicle());

            // A mount that throws, and one that reports success without the rider on the seat, release it too.
            h.tick();
            h.furniture.seats().useMounter((seat, player) -> { throw new IllegalStateException("the mount broke"); });
            assertEquals(AbilityOutcome.FAILED, drive(h, request(h, ann, chair, OptionalInt.empty())).outcome());
            assertEquals(Release.FAILED, h.lastRelease.get(ann.getUniqueId()));
            assertTrue(h.furniture.seats().holder(chair.instanceId(), 0).isEmpty());
            h.tick();
            h.furniture.seats().useMounter((seat, player) -> true);
            Seated loose = drive(h, request(h, ann, chair, OptionalInt.empty()));
            assertEquals(AbilityOutcome.FAILED, loose.outcome());
            assertTrue(loose.detail().contains("did not hold"), loose.detail());
            assertTrue(h.furniture.seats().holder(chair.instanceId(), 0).isEmpty());

            // A reservation whose seat entity went before its mount goes stale, and is released.
            h.tick();
            h.furniture.seats().useMounter(Entity::addPassenger);
            CompletableFuture<Seated> gone = future(request(h, ann, chair, OptionalInt.empty()));
            seat(chair, 0).remove();
            h.tick();
            assertEquals(AbilityOutcome.STALE, gone.join().outcome());
            assertEquals(Release.STALE, h.lastRelease.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
            assertEquals(0, h.furniture.seats().held());
        }
    }

    // ---- Every way a seat is released.

    @Test
    void everyWayAPlayerLeavesReleasesTheSeatAndTakesThemOffItsEntity() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            WorldMock elsewhere = server.addSimpleWorld("elsewhere");
            Map<Release, Consumer<PlayerMock>> ways = new LinkedHashMap<>();
            ways.put(Release.DISMOUNTED, player -> assertTrue(player.leaveVehicle()));
            ways.put(Release.DIED, player -> player.setHealth(0));
            ways.put(Release.LOGGED_OUT, PlayerMock::disconnect);
            // MockBukkit refuses to teleport a rider without raising the event; Paper raises it (its order is a live obligation).
            ways.put(Release.TELEPORTED, player -> call(new PlayerTeleportEvent(player, player.getLocation(), new Location(world, 40, 64, 40),
                PlayerTeleportEvent.TeleportCause.COMMAND)));
            ways.put(Release.CHANGED_WORLD, player -> call(new PlayerChangedWorldEvent(player, elsewhere)));
            for (var way : ways.entrySet()) {
                h.tick();
                PlayerMock sitter = visitor(2, 2);
                seatOn(h, sitter, chair, 0);
                way.getValue().accept(sitter);
                String cause = way.getKey().name();
                assertEquals(way.getKey(), h.lastRelease.get(sitter.getUniqueId()), cause);
                // A death or a teleport is read at MONITOR, which only observes: the entity lets go of the player on a later tick.
                if (way.getKey() == Release.DIED || way.getKey() == Release.TELEPORTED)
                    assertTrue(sitter.isInsideVehicle(), cause + ": nothing is dismounted inside the event");
                h.tick();
                assertFalse(sitter.isInsideVehicle(), cause);
                assertTrue(seat(chair, 0).getPassengers().isEmpty(), cause);
                assertTrue(h.furniture.seats().holder(chair.instanceId(), 0).isEmpty(), cause);
            }
            // A dismount or a teleport another plugin refused did not happen: the player stays seated.
            h.tick();
            PlayerMock kept = visitor(2, 2);
            seatOn(h, kept, chair, 0);
            Listener refusing = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void dismount(EntityDismountEvent event) { event.setCancelled(true); }
                @EventHandler(priority = EventPriority.HIGHEST) public void teleport(PlayerTeleportEvent event) { event.setCancelled(true); }
                @EventHandler(priority = EventPriority.HIGHEST) public void death(PlayerDeathEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(refusing, h.owner);
            // MockBukkit answers true even for a refused dismount; the rider stays on, as on Paper.
            kept.leaveVehicle();
            assertTrue(kept.isInsideVehicle());
            call(new PlayerTeleportEvent(kept, kept.getLocation(), new Location(world, 40, 64, 40), PlayerTeleportEvent.TeleportCause.COMMAND));
            kept.setHealth(0);
            HandlerList.unregisterAll(refusing);
            assertTrue(h.furniture.seats().seated(kept.getUniqueId()));
            assertEquals(seat(chair, 0), kept.getVehicle());
        }
    }

    @Test
    void anInstanceThatStopsBeingUsableReleasesItsSeatsAndPutsItsPlayersDownSafely() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance other = placed(h, 6, 2, 180, KEY);
            // Removal: the seated player is put down at the safe cell in front of the seat, facing its way; then the chair goes.
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            UUID seatId = seat(chair, 0).getUniqueId();
            leftClick(visitor(2, 2), barrier(chair));
            h.tick();
            assertTrue(h.furniture.at(chair.anchor()).isEmpty(), "removed");
            assertEquals(Release.REMOVED, h.lastRelease.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector(), "the cell in front of the seat");
            assertEquals(0, Math.floorMod(Math.round(ann.getLocation().getYaw()), 360));
            assertNull(valid(seatId));

            // Its entities unloading (the close hook, UNLOADED): released, put down; loaded again, the seat is free and usable.
            PlayerMock bea = visitor(6, 2);
            seatOn(h, bea, other, 0);
            call(new EntitiesUnloadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            assertEquals(Release.UNLOADED, h.lastRelease.get(bea.getUniqueId()));
            assertTrue(bea.isInsideVehicle(), "the unload is observed at MONITOR: nothing moves inside it");
            h.tick();
            assertFalse(bea.isInsideVehicle());
            assertEquals(new Location(world, 6.5, 64, 3.5).toVector(), bea.getLocation().toVector(), "put down in front of the seat");
            call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            for (int tick = 0; tick < 3 && !h.furniture.usable(other.instanceId()); tick++) h.tick();
            assertTrue(h.furniture.usable(other.instanceId()));
            assertTrue(h.furniture.seats().holder(other.instanceId(), 0).isEmpty());

            // Conflicted: a plugin after Content let a change take its barrier; compared again, conflicted, its seat released.
            h.tick();
            PlayerMock cid = visitor(6, 2);
            seatOn(h, cid, other, 0);
            block(at(6, 64, 2)).setType(Material.STONE);
            h.furniture.reopened("a piston", List.of(block(at(6, 64, 2))));
            for (int tick = 0; tick < 3 && h.lastRelease.get(cid.getUniqueId()) == null; tick++) h.tick();
            assertEquals(Release.CONFLICTED, h.lastRelease.get(cid.getUniqueId()));
            assertFalse(cid.isInsideVehicle());
            assertEquals(new Location(world, 6.5, 64, 3.5).toVector(), cid.getLocation().toVector());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(request(h, cid, other, OptionalInt.empty())).outcome());
        }
    }

    @Test
    void aRetiredOrChangedProfileAndAStoppingProviderReleaseEverySeatAndCancelWhatWasNotMounted() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance other = placed(h, 6, 2, 180, KEY);
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            // A new plan with the same profile keeps the seat: occupancy is the module's, not one generation's.
            h.active.activate(plan(CHAIR));
            h.furniture.afterPublication();
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));
            // A changed profile releases it: the chair's seat entities belong to the profile it was placed with.
            h.active.activate(plan(RAISED));
            h.furniture.afterPublication();
            assertEquals(Release.RETIRED, h.lastRelease.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector(), "put down in front of the seat");
            h.tick();
            Seated changed = now(request(h, visitor(2, 2), chair, OptionalInt.empty()));
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, changed.outcome());
            assertTrue(changed.detail().contains("profile changed"), changed.detail());

            // An Item no longer furniture releases it too.
            h.active.activate(plan(CHAIR));
            h.tick();
            PlayerMock bea = visitor(2, 2);
            seatOn(h, bea, chair, 0);
            h.active.activate(ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.item(KEY, "[]")));
            h.furniture.afterPublication();
            assertEquals(Release.RETIRED, h.lastRelease.get(bea.getUniqueId()));
            assertFalse(bea.isInsideVehicle());

            // A reservation made under an earlier plan never mounts, whether or not the publication's notice came first.
            h.active.activate(plan(CHAIR));
            h.tick();
            PlayerMock cid = visitor(2, 2);
            CompletableFuture<Seated> replaced = future(request(h, cid, chair, OptionalInt.empty()));
            h.active.activate(plan(CHAIR));
            h.tick();
            assertEquals(AbilityOutcome.STALE, replaced.join().outcome());
            assertFalse(cid.isInsideVehicle());
            h.tick();
            PlayerMock dan = visitor(2, 2);
            CompletableFuture<Seated> noticed = future(request(h, dan, chair, OptionalInt.empty()));
            h.active.activate(plan(CHAIR));
            h.furniture.afterPublication();
            assertTrue(noticed.isDone());
            assertEquals(AbilityOutcome.STALE, noticed.join().outcome());
            assertEquals(0, h.furniture.seats().held());

            // The provider stops (Content's disable closes it): a pending request is cancelled, a seated player put down, and
            // every later request cancelled.
            h.tick();
            PlayerMock eve = visitor(2, 2);
            seatOn(h, eve, chair, 0);
            h.tick();
            CompletableFuture<Seated> waiting = future(request(h, visitor(6, 2), other, OptionalInt.empty()));
            h.furniture.close();
            assertEquals(AbilityOutcome.CANCELLED, waiting.join().outcome());
            assertEquals(Release.STOPPED, h.lastRelease.get(eve.getUniqueId()));
            assertFalse(eve.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), eve.getLocation().toVector());
            assertEquals(AbilityOutcome.CANCELLED, now(request(h, visitor(2, 2), chair, OptionalInt.empty())).outcome());
        }
    }

    // ---- What Extensions see.

    @Test
    void everySeatingIsOneSeatedFollowedByOneStoodUpSayingWhyAndAMountThatNeverHeldIsNeither() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance other = placed(h, 6, 2, 180, KEY);
            List<Occurrence> seen = new ArrayList<>();
            for (Kind kind : Kind.values()) h.furniture.events().subscribe(kind, ITEM, seen::add);
            WorldMock elsewhere = server.addSimpleWorld("elsewhere");
            Map<FurnitureEventsContract.Release, Consumer<PlayerMock>> ways = new LinkedHashMap<>();
            ways.put(FurnitureEventsContract.Release.LEFT, player -> assertTrue(player.leaveVehicle()));
            ways.put(FurnitureEventsContract.Release.DIED, player -> player.setHealth(0));
            ways.put(FurnitureEventsContract.Release.QUIT, PlayerMock::disconnect);
            ways.put(FurnitureEventsContract.Release.MOVED, player -> call(new PlayerTeleportEvent(player, player.getLocation(),
                new Location(world, 40, 64, 40), PlayerTeleportEvent.TeleportCause.COMMAND)));
            for (var way : ways.entrySet()) {
                h.tick();
                PlayerMock sitter = visitor(2, 2);
                Seated seated = seated(h, sitter, chair, seen);
                way.getValue().accept(sitter);
                h.tick();
                assertStoodUp(seen, sitter, chair, seated, way.getKey());
            }
            h.tick();
            PlayerMock traveller = visitor(2, 2);
            Seated travelling = seated(h, traveller, chair, seen);
            call(new PlayerChangedWorldEvent(traveller, elsewhere));
            assertStoodUp(seen, traveller, chair, travelling, FurnitureEventsContract.Release.MOVED);

            // A changed profile takes the seat away with the furniture it was placed with.
            h.tick();
            PlayerMock ann = visitor(2, 2);
            Seated annSeated = seated(h, ann, chair, seen);
            h.active.activate(plan(RAISED));
            h.furniture.afterPublication();
            assertStoodUp(seen, ann, chair, annSeated, FurnitureEventsContract.Release.FURNITURE_GONE);
            h.active.activate(plan(CHAIR));

            // Removed, unloaded, conflicted: the furniture went.
            h.tick();
            PlayerMock bea = visitor(2, 2);
            Seated beaSeated = seated(h, bea, chair, seen);
            leftClick(visitor(2, 2), barrier(chair));
            h.tick();
            assertTrue(h.furniture.at(chair.anchor()).isEmpty(), "removed");
            assertEquals(Kind.REMOVED, seen.remove(seen.size() - 1).kind(), "its removal follows the seat it freed");
            assertStoodUp(seen, bea, chair, beaSeated, FurnitureEventsContract.Release.FURNITURE_GONE);
            PlayerMock cid = visitor(6, 2);
            Seated cidSeated = seated(h, cid, other, seen);
            call(new EntitiesUnloadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            assertStoodUp(seen, cid, other, cidSeated, FurnitureEventsContract.Release.FURNITURE_GONE);
            h.tick();
            call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
            for (int tick = 0; tick < 3 && !h.furniture.usable(other.instanceId()); tick++) h.tick();
            h.tick();
            PlayerMock dan = visitor(6, 2);
            Seated danSeated = seated(h, dan, other, seen);
            block(at(6, 64, 2)).setType(Material.STONE);
            h.furniture.reopened("a piston", List.of(block(at(6, 64, 2))));
            for (int tick = 0; tick < 3 && seen.isEmpty(); tick++) h.tick();
            assertStoodUp(seen, dan, other, danSeated, FurnitureEventsContract.Release.FURNITURE_GONE);
            h.tick();
            assertTrue(seen.isEmpty(), "each seating stood up exactly once");

            // A mount refused or failed never seated anyone, so nobody stood up either.
            ContentFurnitureInstance third = placed(h, 2, 7, 180, KEY);
            h.furniture.seats().useMounter((seat, player) -> false);
            assertEquals(AbilityOutcome.DENIED, drive(h, request(h, visitor(2, 7), third, OptionalInt.empty())).outcome());
            h.tick();
            h.furniture.seats().useMounter((seat, player) -> { throw new IllegalStateException("the mount broke"); });
            assertEquals(AbilityOutcome.FAILED, drive(h, request(h, visitor(2, 7), third, OptionalInt.empty())).outcome());
            assertTrue(seen.stream().noneMatch(occurrence -> occurrence.kind().occupancy()), "no occupancy without a mount");

            // Content stopping closes the subscriptions first: its put-down tells no one.
            h.tick();
            h.furniture.seats().useMounter(Entity::addPassenger);
            PlayerMock eve = visitor(2, 7);
            seated(h, eve, third, seen);
            h.furniture.close();
            assertEquals(Release.STOPPED, h.lastRelease.get(eve.getUniqueId()));
            assertTrue(seen.isEmpty(), "no stand-up is delivered once Content stopped");
        }
    }

    /** Seated through the contract: exactly one SEATED, naming the player, the seat and the interaction, with no reason. */
    private Seated seated(Harness h, PlayerMock player, ContentFurnitureInstance instance, List<Occurrence> seen) {
        seen.clear();
        Seated seated = drive(h, request(h, player, instance, OptionalInt.empty()));
        assertEquals(AbilityOutcome.APPLIED, seated.outcome(), seated.detail());
        List<Occurrence> occupancy = seen.stream().filter(occurrence -> occurrence.kind().occupancy()).toList();
        assertEquals(1, occupancy.size(), "one SEATED per seating");
        Occurrence sat = occupancy.get(0);
        assertEquals(Kind.SEATED, sat.kind());
        assertEquals(player.getUniqueId(), sat.playerId().orElseThrow());
        assertEquals(instance.instanceId(), sat.furniture().instanceId());
        assertEquals(seated.seat().getAsInt(), sat.occupancy().orElseThrow().spot());
        assertEquals(seated.interactionId().orElseThrow(), sat.occupancy().orElseThrow().interactionId());
        assertTrue(sat.occupancy().orElseThrow().reason().isEmpty());
        seen.clear();
        return seated;
    }

    /** Exactly one STOOD_UP since the player sat: the same player, seat and interaction, and why. */
    private static void assertStoodUp(List<Occurrence> seen, PlayerMock player, ContentFurnitureInstance instance, Seated seated,
                                      FurnitureEventsContract.Release reason) {
        assertEquals(1, seen.size(), reason + ": " + seen);
        Occurrence stood = seen.remove(0);
        assertEquals(Kind.STOOD_UP, stood.kind(), reason.name());
        assertEquals(player.getUniqueId(), stood.playerId().orElseThrow());
        assertEquals(instance.instanceId(), stood.furniture().instanceId());
        assertEquals(seated.seat().getAsInt(), stood.occupancy().orElseThrow().spot());
        assertEquals(seated.interactionId().orElseThrow(), stood.occupancy().orElseThrow().interactionId());
        assertEquals(java.util.Optional.of(reason), stood.occupancy().orElseThrow().reason());
    }

    // ---- Ejection.

    @Test
    void aRemovalThatWouldNeedAnUnsafeEjectionIsRefusedAndTheSeatedPlayerStays() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            // A chair on a pillar, with nothing but a drop around it.
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            PlayerMock remover = visitor(2, 2);
            leftClick(remover, barrier(chair));
            h.tick();
            assertTrue(h.furniture.usable(chair.instanceId()), "the removal was refused: nothing changed");
            assertEquals(seat(chair, 0), ann.getVehicle());
            assertTrue(h.furniture.seats().seated(ann.getUniqueId()));
            assertEquals(ContentFurnitureRuntime.BLOCKING, barrier(chair).getType());
            assertEquals(0, world.getEntitiesByClass(Item.class).size(), "no drop");

            // Hazardous ground is no safe place either.
            for (int x = 0; x <= 4; x++) for (int z = 0; z <= 4; z++) if (x != 2 || z != 2) block(at(x, 63, z)).setType(Material.MAGMA_BLOCK);
            h.tick();
            leftClick(remover, barrier(chair));
            h.tick();
            assertTrue(h.furniture.usable(chair.instanceId()));
            assertEquals(seat(chair, 0), ann.getVehicle());

            // Solid ground in front of the seat: the next removal puts her down there and removes the chair.
            block(at(2, 63, 3)).setType(Material.STONE);
            h.tick();
            leftClick(remover, barrier(chair));
            h.tick();
            assertTrue(h.furniture.at(chair.anchor()).isEmpty());
            assertFalse(ann.isInsideVehicle());
            assertEquals(new Location(world, 2.5, 64, 3.5).toVector(), ann.getLocation().toVector());
        }
    }

    @Test
    void aPutDownAPluginRefusesLeavesThePlayerOnTheSeatAndRefusesTheRemoval() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            Listener refusing = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void teleport(PlayerTeleportEvent event) {
                    if (event.getCause() == PlayerTeleportEvent.TeleportCause.PLUGIN) event.setCancelled(true);
                }
            };
            server.getPluginManager().registerEvents(refusing, h.owner);
            // Taken off, then the put-down refused: she goes back on the seat rather than stand inside the chair it leaves.
            leftClick(visitor(2, 2), barrier(chair));
            h.tick();
            HandlerList.unregisterAll(refusing);
            assertTrue(h.furniture.usable(chair.instanceId()), "the removal was refused: nothing changed");
            assertEquals(seat(chair, 0), ann.getVehicle());
            assertEquals(ContentFurnitureRuntime.BLOCKING, barrier(chair).getType());
            // Standing up herself frees the seat entity for anyone.
            assertTrue(ann.leaveVehicle());
            assertTrue(seat(chair, 0).getPassengers().isEmpty());
        }
    }

    @Test
    void aPlayerPutBackOnTheSeatAfterARefusedPutDownLeavesItAtLogoutAndWhenContentStops() throws Exception {
        Path directory = root.resolve("remounted");
        ContentFurnitureInstance chair;
        UUID seatId;
        try (Harness h = new Harness(plan(CHAIR), directory)) {
            floor();
            chair = placed(h, 2, 2, 180, KEY);
            seatId = seat(chair, 0).getUniqueId();
            AtomicBoolean refuse = new AtomicBoolean();
            server.getPluginManager().registerEvents(refusingPutDowns(refuse), h.owner);
            server.getPluginManager().registerEvents(savingOnQuit(), h.owner);

            // A refused removal puts Ann back on the seat she was taken off: she rides its entity and holds no seat.
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            PlayerMock remover = visitor(2, 2);
            refuse.set(true);
            leftClick(remover, barrier(chair));
            h.tick();
            refuse.set(false);
            assertEquals(seat(chair, 0), ann.getVehicle());
            assertFalse(h.furniture.seats().seated(ann.getUniqueId()));
            // Logging out, she leaves it before the server saves her: the seat entity stays in the world, the chair whole.
            ann.disconnect();
            assertFalse(ann.isInsideVehicle(), "never saved as her vehicle");
            assertNotNull(valid(seatId), "the seat entity stays in the world");
            compareAgain(h, chair);
            assertTrue(h.furniture.usable(chair.instanceId()));
            assertEquals(0, h.furniture.health().conflicted());

            // The same when Content stops.
            h.tick();
            PlayerMock bea = visitor(2, 2);
            seatOn(h, bea, chair, 0);
            refuse.set(true);
            leftClick(remover, barrier(chair));
            h.tick();
            assertEquals(seat(chair, 0), bea.getVehicle());
            assertFalse(h.furniture.seats().seated(bea.getUniqueId()));
            h.stop();
            assertFalse(bea.isInsideVehicle(), "never saved as her vehicle");
        }
        // The server saves every player still online after Content stopped.
        server.getOnlinePlayers().forEach(this::savedByTheServer);
        assertNotNull(valid(seatId));
        try (Harness again = new Harness(plan(CHAIR), directory)) {
            settleUsable(again, chair);
            assertEquals(0, again.furniture.health().conflicted());
        }
    }

    @Test
    void aPlayerAPluginKeptOnAReleasedSeatLeavesItAtLogoutAndWhenContentStops() throws Exception {
        try (Harness h = new Harness(plan(CHAIR), root)) {
            floor();
            ContentFurnitureInstance chair = placed(h, 2, 2, 180, KEY);
            UUID seatId = seat(chair, 0).getUniqueId();
            server.getPluginManager().registerEvents(savingOnQuit(), h.owner);
            AtomicBoolean keep = new AtomicBoolean();
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void dismount(EntityDismountEvent event) {
                    if (keep.get()) event.setCancelled(true);
                }
            }, h.owner);

            // A plugin cancels Content's dismount: the removal is refused, and Ann stays on a seat she no longer holds.
            PlayerMock ann = visitor(2, 2);
            seatOn(h, ann, chair, 0);
            keep.set(true);
            leftClick(visitor(2, 2), barrier(chair));
            h.tick();
            assertTrue(h.furniture.usable(chair.instanceId()), "the removal was refused");
            assertEquals(seat(chair, 0), ann.getVehicle());
            assertFalse(h.furniture.seats().seated(ann.getUniqueId()));
            // Once the plugin lets go, logging out takes her off, though no seat is hers.
            keep.set(false);
            ann.disconnect();
            assertFalse(ann.isInsideVehicle());
            assertNotNull(valid(seatId));
            compareAgain(h, chair);
            assertTrue(h.furniture.usable(chair.instanceId()));
            assertEquals(0, h.furniture.health().conflicted());

            // Content stopping does the same.
            h.tick();
            PlayerMock bea = visitor(2, 2);
            seatOn(h, bea, chair, 0);
            keep.set(true);
            leftClick(visitor(2, 2), barrier(chair));
            h.tick();
            assertEquals(seat(chair, 0), bea.getVehicle());
            keep.set(false);
            h.stop();
            assertFalse(bea.isInsideVehicle());
            assertNotNull(valid(seatId));
        }
    }

    /** While {@code refuse} is set, refuses Content's put-down teleport, as a combat-tag or region plugin might. */
    private static Listener refusingPutDowns(AtomicBoolean refuse) {
        return new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void teleport(PlayerTeleportEvent event) {
                if (refuse.get() && event.getCause() == PlayerTeleportEvent.TeleportCause.PLUGIN) event.setCancelled(true);
            }
        };
    }

    /** Once every plugin saw the logout, the server saves the player ({@link #savedByTheServer}). */
    private Listener savingOnQuit() {
        return new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void quit(PlayerQuitEvent event) { savedByTheServer(event.getPlayer()); }
        };
    }

    /** What Paper's {@code PlayerList.remove} does and MockBukkit does not: the player's root vehicle is saved into their data and
     * discarded from the world. */
    private void savedByTheServer(Player player) {
        Entity vehicle = player.getVehicle();
        if (vehicle == null) return;
        while (vehicle.getVehicle() != null) vehicle = vehicle.getVehicle();
        vehicle.remove();
    }

    /** The chunk's entities unload and load again, so the instance is compared with the world afresh. */
    private void compareAgain(Harness h, ContentFurnitureInstance instance) {
        call(new EntitiesUnloadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
        h.tick();
        call(new EntitiesLoadEvent(world.getChunkAt(0, 0), List.of(world.getChunkAt(0, 0).getEntities())));
        for (int tick = 0; tick < 5 && !h.furniture.usable(instance.instanceId()); tick++) h.tick();
    }

    // ---- Restart.

    @Test
    void aRestartFreesEverySeatAndNeverDuplicatesOrOrphansASeatEntity() throws Exception {
        Path directory = root.resolve("restart");
        ContentFurnitureInstance sofa;
        PlayerMock ann = null;
        // Graceful: Content's disable puts every seated player down before the server saves them.
        try (Harness first = new Harness(plan(SOFA), directory)) {
            floor();
            sofa = placed(first, 2, 2, 180, KEY);
            ann = visitor(2, 2);
            seatOn(first, ann, sofa, 0);
            first.stop();
            assertEquals(Release.STOPPED, first.lastRelease.get(ann.getUniqueId()));
            assertFalse(ann.isInsideVehicle());
        }
        int stands = armorStands();
        assertEquals(2, stands);
        PlayerMock bea;
        try (Harness second = new Harness(plan(SOFA), directory)) {
            settleUsable(second, sofa);
            assertEquals(sofa.entities(), second.furniture.instance(sofa.instanceId()).orElseThrow().entities(), "the same entities, by UUID");
            assertTrue(second.furniture.seats().holder(sofa.instanceId(), 0).isEmpty());
            assertTrue(second.furniture.seats().holder(sofa.instanceId(), 1).isEmpty());
            bea = visitor(2, 2);
            seatOn(second, bea, sofa, 0);
            // A crash: the server stops without Content's disable, and Bea was saved riding her seat.
            second.crash();
        }
        assertTrue(bea.isInsideVehicle(), "the crash left her on the seat entity");
        // Another player comes back riding the other seat entity, restored with them by the server.
        PlayerMock cid = visitor(2, 2);
        assertTrue(seat(sofa, 1).addPassenger(cid));
        try (Harness third = new Harness(plan(SOFA), directory)) {
            settleUsable(third, sofa);
            assertFalse(bea.isInsideVehicle(), "nothing is restored as occupied");
            assertFalse(cid.isInsideVehicle());
            assertEquals(stands, armorStands(), "no seat entity duplicated");
            Set<UUID> tagged = world.getEntities().stream().filter(Entity::isValid)
                .filter(entity -> sofa.instanceId().toString().equals(ContentFurnitureRuntime.tagOf(entity)))
                .map(Entity::getUniqueId).collect(Collectors.toSet());
            assertEquals(Set.copyOf(sofa.entities()), tagged, "no seat entity orphaned or extra: exactly the record's");
            assertEquals(0, third.furniture.seats().held());
            assertEquals(0, third.furniture.health().conflicted());
            seatOn(third, visitor(2, 2), sofa, 0);

            // A player who joins riding a furniture entity no one holds is taken off it.
            PlayerMock eve = visitor(2, 2);
            HandlerList.unregisterAll(third.seatListener);
            assertTrue(seat(sofa, 1).addPassenger(eve));
            server.getPluginManager().registerEvents(third.seatListener, third.owner);
            call(new PlayerJoinEvent(eve, Component.empty()));
            assertFalse(eve.isInsideVehicle());
        }
        assertTrue(ann != null && !ann.isInsideVehicle());
    }

    // ---- The listener.

    @Test
    void theSeatListenerDecidesOnlyADenyAtHighestAndReadsLeavingAtMonitorOnceItStood() {
        Map<Class<?>, EventPriority> expected = new HashMap<>();
        expected.put(EntityMountEvent.class, EventPriority.HIGHEST);
        expected.put(EntityDismountEvent.class, EventPriority.MONITOR);
        expected.put(PlayerDeathEvent.class, EventPriority.MONITOR);
        expected.put(PlayerTeleportEvent.class, EventPriority.MONITOR);
        expected.put(PlayerChangedWorldEvent.class, EventPriority.HIGHEST);
        expected.put(org.bukkit.event.player.PlayerQuitEvent.class, EventPriority.HIGHEST);
        expected.put(PlayerJoinEvent.class, EventPriority.HIGHEST);
        Map<Class<?>, EventPriority> found = new HashMap<>();
        for (Method method : BukkitContentFurnitureSeatListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler != null) found.put(method.getParameterTypes()[0], handler.priority());
        }
        assertEquals(expected, found);
    }

    // ---- Fixtures.

    private static String seated(String profile, String seats) {
        return profile.substring(0, profile.length() - 1) + ",\"seats\":" + seats + "}";
    }

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    /** The furniture Item beside a seatless stool, {@link #STOOL}, in one plan. */
    private static ContentPlan withStool(String config) throws Exception {
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(config)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(STOOL, ContentFurnitureProfileContractTest.CHAIR))));
    }

    /** Solid ground under every cell a player might be put down on. */
    private void floor() {
        for (int x = 0; x <= 10; x++) for (int z = 0; z <= 12; z++) block(at(x, 63, z)).setType(Material.STONE);
    }

    /** Placed by a builder looking along {@code yaw}, committed and durable. */
    private ContentFurnitureInstance placed(Harness h, int x, int z, float yaw, String key) {
        PlayerMock builder = server.addPlayer();
        builder.teleport(new Location(world, 8.5, 100, 8.5, yaw, 0));
        builder.getInventory().setItemInMainHand(h.stack(key, 1));
        Block support = block(at(x, 63, z));
        if (support.getType().isAir()) support.setType(Material.STONE);
        assertEquals(ContentFurnitureRuntime.Placement.RESERVED, h.furniture.place(builder, EquipmentSlot.HAND,
            builder.getInventory().getItemInMainHand(), support, BlockFace.UP), "placing at " + x + " " + z);
        h.settle();
        for (int tick = 0; tick < 5 && h.furniture.at(at(x, 64, z)).filter(record ->
            record.status() == ContentFurnitureInstance.Status.COMMITTED).isEmpty(); tick++) h.tick();
        ContentFurnitureInstance instance = h.furniture.at(at(x, 64, z)).orElseThrow();
        assertEquals(ContentFurnitureInstance.Status.COMMITTED, instance.status());
        assertTrue(h.furniture.usable(instance.instanceId()));
        return instance;
    }

    private void settleUsable(Harness h, ContentFurnitureInstance instance) {
        for (int tick = 0; tick < 5 && !h.furniture.usable(instance.instanceId()); tick++) h.tick();
        assertTrue(h.furniture.usable(instance.instanceId()), "compared and usable after the restart");
    }

    /** Seated through the contract, and riding that seat's own entity. */
    private void seatOn(Harness h, PlayerMock player, ContentFurnitureInstance instance, int seat) {
        Seated seated = drive(h, request(h, player, instance, OptionalInt.of(seat)));
        assertEquals(AbilityOutcome.APPLIED, seated.outcome(), seated.detail());
        assertEquals(seat(instance, seat), player.getVehicle());
    }

    private EffectOperation<Seated> request(Harness h, Player player, ContentFurnitureInstance instance, OptionalInt seat) {
        return h.furniture.seats().request(new FurnitureSeatContract.Request(player.getUniqueId(), instance.instanceId(),
            new RuntimeResourceReference("theatron:item", instance.itemKey()), seat));
    }

    private static CompletableFuture<Seated> future(EffectOperation<Seated> operation) {
        return operation.getCompletion().toCompletableFuture();
    }

    /** An answer given inside the call: a refusal, or the seat already held. */
    private static Seated now(EffectOperation<Seated> operation) {
        CompletableFuture<Seated> future = future(operation);
        assertTrue(future.isDone(), "answered inside the call");
        return future.join();
    }

    /** Ticks until the mount ran, then the answer. */
    private static Seated drive(Harness h, EffectOperation<Seated> operation) {
        CompletableFuture<Seated> future = future(operation);
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone(), "the mount ran within a few ticks");
        return future.join();
    }

    /** The seat's entity: after the display and the one hitbox every profile here has. */
    private ArmorStand seat(ContentFurnitureInstance instance, int seat) {
        return (ArmorStand) world.getEntity(instance.entities().get(2 + seat));
    }

    private Entity valid(UUID id) {
        Entity entity = world.getEntity(id);
        return entity != null && entity.isValid() ? entity : null;
    }

    private int armorStands() {
        return (int) world.getEntitiesByClass(ArmorStand.class).stream().filter(Entity::isValid).count();
    }

    /** Standing two cells south of the anchor, facing it: within reach of every part. */
    private PlayerMock visitor(int x, int z) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, x + 0.5, 64, z + 2.5, 180, 0));
        return player;
    }

    private Block barrier(ContentFurnitureInstance instance) { return block(instance.anchor()); }

    private PlayerInteractEvent useBarrier(Player player, Block barrier) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private PlayerInteractEvent leftClick(Player player, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** Both runtimes and both listeners, their journals on a queue of disk work and later ticks on the server's scheduler. */
    private final class Harness implements AutoCloseable {
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureSeats" + (++harnesses));
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain(owner);
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final ContentFurnitureRuntime furniture;
        final Listener seatListener;
        final List<Listener> listeners = new ArrayList<>();
        final Map<UUID, Release> lastRelease = new HashMap<>();
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER);
            blocks.share(furniture);
            furniture.seats().onReleased(lastRelease::put);
            seatListener = new BukkitContentFurnitureSeatListener(furniture.seats());
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.add(seatListener);
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, owner));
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

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        /** Content's disable, in its order: listeners off, the runtimes closed, the journals drained. */
        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
            server.getScheduler().cancelTasks(owner);
        }

        /** The process dies: nothing of Content's runs again, and nothing of it is closed. */
        void crash() {
            if (stopped) return;
            stopped = true;
            settle();
            listeners.forEach(HandlerList::unregisterAll);
            server.getScheduler().cancelTasks(owner);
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
