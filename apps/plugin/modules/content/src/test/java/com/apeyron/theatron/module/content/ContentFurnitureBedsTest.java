package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureBedContract;
import com.apeyron.theatron.api.content.FurnitureBedContract.Rested;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Release;
import com.apeyron.theatron.api.content.FurnitureSeatContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.Statistic;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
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
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Furniture beds on actual world cells: a click or an Extension's request lays the player on the nearest free bed on a later tick
 * (teleported to the cell, shown lying by the presentation, counted for the night and the phantoms as the bed says), one player per
 * bed and one bed or seat per player, and every way a sleeper gets up goes through the one rise path, with exactly one
 * {@code BED_LEFT} saying why. Without a presentation (no PacketEvents) beds refuse and everything else works.
 */
final class ContentFurnitureBedsTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String CHAIR_KEY = "theatron:stool";
    private static final String ANCHOR = "{\"x\":0,\"y\":0,\"z\":0}";
    private static final String NEXT = "{\"x\":1,\"y\":0,\"z\":0}";
    private static final String CELLS = ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "," + NEXT + "]",
        "[" + ANCHOR + "," + NEXT + "]", "[{\"x\":0.5,\"y\":0,\"z\":0,\"width\":1,\"height\":1}]");
    /** A double bed: two cells along x, both barriers, a bed on each with the head toward the furniture's back. */
    private static final String DOUBLE = bedded(CELLS, bed(0, true, true) + "," + bed(1, true, true));
    /** The same two spots as a bench: lying there neither skips the night nor resets phantoms. */
    private static final String BENCH = bedded(CELLS, bed(0, false, false) + "," + bed(1, false, false));
    /** The double bed republished with only its first bed. */
    private static final String SINGLE = bedded(CELLS, bed(0, true, true));
    /** One bed and one seat on the same furniture. */
    private static final String DAYBED = bedded(CELLS.substring(0, CELLS.length() - 1)
        + ",\"seats\":[{\"x\":1,\"y\":0.5,\"z\":0,\"facing\":0}]}", bed(0, true, true));
    private static final String CHAIR = ContentFurnitureProfileContractTest.profile("cardinal", "[" + ANCHOR + "]", "[" + ANCHOR + "]",
        "[" + ContentFurnitureProfileContractTest.HITBOX + "]").replaceFirst("}$", ",\"seats\":[{\"x\":0,\"y\":0.5,\"z\":0,\"facing\":0}]}");
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final Logger LOGGER = Logger.getLogger("content-furniture-beds-test");

    @TempDir Path root;
    private ServerMock server;
    private WorldMock world;
    private int harnesses;
    private int players;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("beds");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Lying down.

    @Test
    void aClickLaysThePlayerOnTheNearestFreeBedOnALaterTickAndCountsThemForTheNightAndThePhantoms() throws Exception {
        try (Harness h = new Harness(plan(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            List<Occurrence> seen = subscribe(h);
            Sleeper ann = visitor(3, 2);
            ann.setStatistic(Statistic.TIME_SINCE_REST, 5000);

            useBarrier(ann, block(bed.anchor()));
            assertEquals(ann.getUniqueId(), h.furniture.beds().holder(bed.instanceId(), 1).orElseThrow(),
                "the bed nearest her, reserved at admission");
            assertFalse(h.presentation.lying.containsKey(ann.getUniqueId()), "she lies down on a later tick, never inside the click");
            h.tick();
            assertTrue(h.furniture.beds().lying(ann.getUniqueId()));
            Location at = ann.getLocation();
            assertEquals(new Location(world, 3.5, 64.6875, 2.5).toVector(), at.toVector(), "where the vanilla client puts a sleeper");
            assertEquals(180, Math.floorMod(Math.round(at.getYaw()), 360), "looking the way her head points");
            assertEquals(block(at(3, 64, 2)), h.presentation.lying.get(ann.getUniqueId()));
            assertEquals(BlockFace.NORTH, h.presentation.heads.get(ann.getUniqueId()));
            assertFalse(ann.isSleepingIgnored(), "vanilla does not count her before she has lain as long as a vanilla sleeper");
            assertEquals(0, ann.getStatistic(Statistic.TIME_SINCE_REST), "a resetPhantoms bed resets the time since rest");
            assertEquals(List.of(Kind.BED_ENTERED), kinds(seen));
            assertEquals(1, seen.get(0).occupancy().orElseThrow().spot());
            assertEquals(ann.getUniqueId(), seen.get(0).playerId().orElseThrow());

            // A player who starts tracking her (joins, walks into range) is shown her lying once the server has sent her to them.
            PlayerMock viewer = server.addPlayer();
            call(new io.papermc.paper.event.player.PlayerTrackEntityEvent(viewer, ann));
            assertTrue(h.presentation.shown.isEmpty(), "never before the server sent the sleeper");
            h.tick();
            assertEquals(1, h.presentation.shown.size());
            assertEquals(viewer.getUniqueId(), h.presentation.shown.get(0)[0]);
            assertEquals(ann.getUniqueId(), h.presentation.shown.get(0)[1]);

            // The other bed goes to the next player; with both taken, the third is told.
            Sleeper bea = visitor(3, 2);
            useBarrier(bea, block(bed.anchor()));
            h.tick();
            assertEquals(bea.getUniqueId(), h.furniture.beds().holder(bed.instanceId(), 0).orElseThrow());
            assertTrue(h.furniture.beds().lying(bea.getUniqueId()));
            Sleeper cid = visitor(2, 2);
            useBarrier(cid, block(bed.anchor()));
            assertTold(cid, "Letto occupato");
            h.tick();
            assertFalse(h.furniture.beds().holds(cid.getUniqueId()));
            assertEquals(new Location(world, 2.5, 64, 4.5).toVector(), cid.getLocation().toVector(), "she stayed where she stood");

            // Once she has lain as long as vanilla's deep sleep, a skipNight bed counts her as vanilla counts a sleeper.
            for (int tick = 0; tick < FurnitureNightSkip.DEEP_SLEEP_TICKS && !ann.isSleepingIgnored(); tick++) h.tick();
            assertTrue(ann.isSleepingIgnored());
            h.furniture.beds().leaveBed(ann.getUniqueId());
            assertFalse(ann.isSleepingIgnored(), "given back as it was");
        }
    }

    @Test
    void aBenchBedNeitherCountsForTheNightNorResetsPhantoms() throws Exception {
        try (Harness h = new Harness(plan(BENCH), root)) {
            floor();
            ContentFurnitureInstance bench = placed(h, 2, 2, 180, KEY);
            Sleeper ann = visitor(2, 2);
            ann.setStatistic(Statistic.TIME_SINCE_REST, 5000);
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, ann, bench, OptionalInt.empty())).outcome());
            assertFalse(ann.isSleepingIgnored());
            assertEquals(5000, ann.getStatistic(Statistic.TIME_SINCE_REST));
            h.furniture.beds().leaveBed(ann.getUniqueId());
            assertFalse(ann.isSleepingIgnored());
            assertEquals(5000, ann.getStatistic(Statistic.TIME_SINCE_REST));
        }
    }

    @Test
    void onePlayerPerBedAndOneBedOrSeatPerPlayer() throws Exception {
        try (Harness h = new Harness(withChair(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance other = placed(h, 2, 7, 180, KEY);
            ContentFurnitureInstance chair = placed(h, 7, 2, 180, CHAIR_KEY);
            Sleeper ann = visitor(2, 2);
            Rested rested = drive(h, request(h, ann, bed, OptionalInt.of(0)));
            assertEquals(AbilityOutcome.APPLIED, rested.outcome(), rested.detail());

            // The same bed asked again is the same answer; another bed or a seat is refused while she lies.
            Rested again = now(request(h, ann, bed, OptionalInt.empty()));
            assertEquals(rested.bed(), again.bed());
            assertEquals(rested.interactionId(), again.interactionId());
            assertEquals(AbilityOutcome.DENIED, now(request(h, ann, other, OptionalInt.empty())).outcome());
            FurnitureSeatContract.Seated seat = h.furniture.seats().request(new FurnitureSeatContract.Request(ann.getUniqueId(),
                chair.instanceId(), new RuntimeResourceReference("theatron:item", CHAIR_KEY), OptionalInt.empty())).getCompletion()
                .toCompletableFuture().join();
            assertEquals(AbilityOutcome.DENIED, seat.outcome(), "a sleeper takes no seat");
            // Her bed is taken for anyone else.
            Sleeper bea = visitor(2, 2);
            Rested taken = now(request(h, bea, bed, OptionalInt.of(0)));
            assertEquals(AbilityOutcome.DENIED, taken.outcome());
            assertTrue(taken.detail().contains("taken"), taken.detail());

            // A seated player lies on no bed: a click says so, a request is refused.
            Sleeper cid = visitor(7, 2);
            FurnitureSeatContract.Seated seated = driveSeat(h, h.furniture.seats().request(new FurnitureSeatContract.Request(
                cid.getUniqueId(), chair.instanceId(), new RuntimeResourceReference("theatron:item", CHAIR_KEY), OptionalInt.empty())));
            assertEquals(AbilityOutcome.APPLIED, seated.outcome(), seated.detail());
            assertEquals(AbilityOutcome.DENIED, now(request(h, cid, other, OptionalInt.empty())).outcome());
            useBarrier(cid, block(bed.anchor()));
            assertTold(cid, "Non puoi sdraiarti qui");
            assertFalse(h.furniture.beds().holds(cid.getUniqueId()));
        }
    }

    @Test
    void theBedRequestAnswersEveryOutcome() throws Exception {
        try (Harness h = new Harness(withChair(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance chair = placed(h, 7, 2, 180, CHAIR_KEY);
            Sleeper ann = visitor(2, 2);
            // No such instance of that Item, no beds, no such bed.
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.bedRequests().request(new FurnitureBedContract.Request(
                ann.getUniqueId(), bed.instanceId(), new RuntimeResourceReference("theatron:item", CHAIR_KEY), OptionalInt.empty())))
                .outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(h.furniture.bedRequests().request(new FurnitureBedContract.Request(
                ann.getUniqueId(), chair.instanceId(), new RuntimeResourceReference("theatron:item", CHAIR_KEY), OptionalInt.empty())))
                .outcome());
            assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, now(request(h, ann, bed, OptionalInt.of(3))).outcome());
            // A spectator is refused by the click's own admission.
            ann.setGameMode(GameMode.SPECTATOR);
            assertEquals(AbilityOutcome.DENIED, now(request(h, ann, bed, OptionalInt.empty())).outcome());
            ann.setGameMode(GameMode.SURVIVAL);
            // Out of reach.
            Sleeper far = visitor(9, 11);
            assertEquals(AbilityOutcome.DENIED, now(request(h, far, bed, OptionalInt.empty())).outcome());
            // The player went offline.
            Sleeper gone = visitor(2, 2);
            gone.disconnect();
            assertEquals(AbilityOutcome.STALE, now(request(h, gone, bed, OptionalInt.empty())).outcome());
            // Admitted, then something changed before the player lay down: the request answers STALE and nobody lies.
            CompletableFuture<Rested> pending = future(request(h, ann, bed, OptionalInt.empty()));
            assertFalse(pending.isDone(), "answered when the player lies down");
            ann.setGameMode(GameMode.SPECTATOR);
            h.tick();
            assertEquals(AbilityOutcome.STALE, pending.join().outcome());
            assertFalse(h.furniture.beds().holds(ann.getUniqueId()));
            ann.setGameMode(GameMode.SURVIVAL);
            // Applied, naming the furniture, the bed and the interaction.
            Rested rested = drive(h, request(h, ann, bed, OptionalInt.empty()));
            assertEquals(AbilityOutcome.APPLIED, rested.outcome());
            assertEquals(bed.instanceId(), rested.furniture().orElseThrow().instanceId());
            // Content stopped.
            h.stop();
            assertEquals(AbilityOutcome.CANCELLED, now(request(h, visitor(2, 2), bed, OptionalInt.empty())).outcome());
        }
    }

    // ---- Getting up.

    @Test
    void everyWayASleeperGetsUpGoesThroughTheOneRisePathWithExactlyOneBedLeftSayingWhy() throws Exception {
        try (Harness h = new Harness(plan(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            List<Occurrence> seen = subscribe(h);
            WorldMock elsewhere = server.addSimpleWorld("elsewhere");
            Map<Release, Consumer<Sleeper>> ways = new LinkedHashMap<>();
            ways.put(Release.LEFT, player -> h.furniture.beds().leaveBed(player.getUniqueId()));
            ways.put(Release.DAMAGED, player -> call(new EntityDamageEvent(player, EntityDamageEvent.DamageCause.FALL, 1)));
            // Damage that kills is the death (the damage event comes first): one BED_LEFT, DIED.
            ways.put(Release.DIED, player -> {
                call(new EntityDamageEvent(player, EntityDamageEvent.DamageCause.FALL, 1000));
                player.setHealth(0);
            });
            ways.put(Release.QUIT, PlayerMock::disconnect);
            ways.put(Release.MOVED, player -> call(new PlayerTeleportEvent(player, player.getLocation(), new Location(world, 9, 64, 11),
                PlayerTeleportEvent.TeleportCause.COMMAND)));
            for (var way : ways.entrySet()) {
                String cause = way.getKey().name();
                h.tick();
                Sleeper sleeper = liesOn(h, bed, seen);
                sleeper.setStatistic(Statistic.TIME_SINCE_REST, 700);
                way.getValue().accept(sleeper);
                assertEquals(List.of(Kind.BED_LEFT), kinds(seen), cause);
                assertEquals(Optional.of(way.getKey()), seen.get(0).occupancy().orElseThrow().reason(), cause);
                assertEquals(1, h.presentation.rises.getOrDefault(sleeper.getUniqueId(), 0), cause + ": shown rising once");
                assertFalse(h.furniture.beds().holds(sleeper.getUniqueId()), cause);
                assertFalse(sleeper.isSleepingIgnored(), cause);
                assertEquals(0, sleeper.getStatistic(Statistic.TIME_SINCE_REST), cause + ": the phantom timer resets on waking");
                h.tick();
                if (way.getKey() == Release.LEFT || way.getKey() == Release.DAMAGED) standsBeside(sleeper, bed, cause);
                seen.clear();
            }
            // Made a spectator: gets up, and is never counted.
            h.tick();
            Sleeper watcher = liesOn(h, bed, seen);
            watcher.setGameMode(GameMode.SPECTATOR);
            call(new org.bukkit.event.player.PlayerGameModeChangeEvent(watcher, GameMode.SPECTATOR));
            assertEquals(List.of(Kind.BED_LEFT), kinds(seen));
            assertEquals(Optional.of(Release.LEFT), seen.get(0).occupancy().orElseThrow().reason());
            seen.clear();
            h.tick();
            Sleeper traveller = liesOn(h, bed, seen);
            call(new PlayerChangedWorldEvent(traveller, elsewhere));
            assertEquals(Optional.of(Release.MOVED), seen.get(0).occupancy().orElseThrow().reason());
            h.tick();
            assertEquals(List.of(Kind.BED_LEFT), kinds(seen), "each lying down got up exactly once");

            // Content stopping right after a damage still puts the sleeper down: nobody stays inside the model.
            seen.clear();
            Sleeper hurt = liesOn(h, bed, seen);
            call(new EntityDamageEvent(hurt, EntityDamageEvent.DamageCause.FALL, 1));
            h.stop();
            standsBeside(hurt, bed, "stopped");
        }
    }

    @Test
    void theFurnitureBrokenOrRepublishedWithoutTheBedWakesItsSleeper() throws Exception {
        try (Harness h = new Harness(plan(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            List<Occurrence> seen = subscribe(h);
            // Republished without the second bed: its sleeper gets up beside it.
            Sleeper ann = visitor(3, 2);
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, ann, bed, OptionalInt.of(1))).outcome());
            seen.clear();
            h.active.activate(plan(SINGLE));
            h.furniture.afterPublication();
            assertEquals(List.of(Kind.BED_LEFT), kinds(seen));
            assertEquals(Optional.of(Release.FURNITURE_GONE), seen.get(0).occupancy().orElseThrow().reason());
            standsBeside(ann, bed, "republished");
            h.active.activate(plan(DOUBLE));
            h.furniture.afterPublication();

            // Broken while someone lies on it: they are put down beside it and the removal goes ahead.
            h.tick();
            Sleeper bea = visitor(2, 2);
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, bea, bed, OptionalInt.empty())).outcome());
            seen.clear();
            leftClick(visitor(2, 2), block(bed.anchor()));
            h.tick();
            assertTrue(h.furniture.at(bed.anchor()).isEmpty(), "removed");
            List<Kind> kinds = kinds(seen);
            assertEquals(List.of(Kind.BED_LEFT, Kind.REMOVED), kinds, "the sleeper got up before the furniture went");
            assertEquals(Optional.of(Release.FURNITURE_GONE), seen.get(0).occupancy().orElseThrow().reason());
            assertEquals(1, h.presentation.rises.get(bea.getUniqueId()));
            assertEquals(64, bea.getLocation().getBlockY(), "standing on the floor");
        }
    }

    // ---- Without PacketEvents.

    @Test
    void withoutAPresentationBedsRefuseAndEveryOtherFurnitureStillWorks() throws Exception {
        try (Harness h = new Harness(withChair(DOUBLE), root, false)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            ContentFurnitureInstance chair = placed(h, 7, 2, 180, CHAIR_KEY);
            // No PacketEvents plugin here: no presentation is made, and no PacketEvents class is ever loaded for it.
            assertFalse(ContentBedSupport.packetEvents());
            assertTrue(ContentBedSupport.presentation(h.main, id -> {}, LOGGER).isEmpty());
            assertFalse(h.furniture.beds().available());
            Sleeper ann = visitor(2, 2);
            useBarrier(ann, block(bed.anchor()));
            assertTold(ann, "Letti non disponibili su questo server");
            h.tick();
            assertFalse(h.furniture.beds().holds(ann.getUniqueId()));
            Rested refused = now(request(h, ann, bed, OptionalInt.empty()));
            assertEquals(AbilityOutcome.DENIED, refused.outcome());
            assertEquals("beds unavailable on this server", refused.detail());
            // A chair seats as before.
            Sleeper bea = visitor(7, 2);
            useBarrier(bea, block(chair.anchor()));
            h.tick();
            h.tick();
            assertTrue(h.furniture.seats().seated(bea.getUniqueId()));
        }
    }

    @Test
    void aDaybedLaysDownFirstAndFallsBackToItsSeat() throws Exception {
        try (Harness h = new Harness(plan(DAYBED), root)) {
            floor();
            ContentFurnitureInstance daybed = placed(h, 2, 2, 180, KEY);
            Sleeper ann = visitor(2, 2);
            useBarrier(ann, block(daybed.anchor()));
            h.tick();
            assertTrue(h.furniture.beds().lying(ann.getUniqueId()), "beds before seats");
            Sleeper bea = visitor(2, 2);
            useBarrier(bea, block(daybed.anchor()));
            h.tick();
            h.tick();
            assertTrue(h.furniture.seats().seated(bea.getUniqueId()), "the bed taken, the seat is the fallback");
        }
    }

    // ---- The night.

    @Test
    void enoughDeepSleepersSkipToMorningClearTheWeatherAndWakeEverySleeperWithMorning() throws Exception {
        try (Harness h = new Harness(plan(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            List<Occurrence> seen = subscribe(h);
            world.setFullTime(24000 * 3 + 18000);
            world.setStorm(true);
            world.setThundering(true);
            Sleeper ann = visitor(2, 2);
            Sleeper bea = visitor(3, 2);
            for (Player other : server.getOnlinePlayers()) if (other != ann && other != bea) other.setGameMode(GameMode.SPECTATOR);
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, ann, bed, OptionalInt.empty())).outcome());
            assertEquals(AbilityOutcome.APPLIED, drive(h, request(h, bea, bed, OptionalInt.empty())).outcome());
            seen.clear();
            for (int tick = 0; tick < FurnitureNightSkip.DEEP_SLEEP_TICKS - 5; tick++) h.tick();
            // (Some lanes' MockBukkit moves the clock with the ticks.)
            assertTrue(world.getFullTime() < 24000 * 4 && !world.isDayTime(), "nobody has slept long enough yet: still night");
            assertTrue(seen.isEmpty());
            for (int tick = 0; tick < 10 && seen.isEmpty(); tick++) h.tick();
            assertEquals(4, world.getFullTime() / 24000, "the next morning");
            assertTrue(world.getFullTime() % 24000 < 20, "its very start: " + world.getFullTime());
            assertFalse(world.hasStorm());
            assertFalse(world.isThundering());
            assertEquals(List.of(Kind.BED_LEFT, Kind.BED_LEFT), kinds(seen));
            for (Occurrence left : seen) assertEquals(Optional.of(Release.MORNING), left.occupancy().orElseThrow().reason());
            assertFalse(h.furniture.beds().holds(ann.getUniqueId()));
            assertFalse(h.furniture.beds().holds(bea.getUniqueId()));
        }
    }

    @Test
    void vanillasOwnNightSkipWakesFurnitureSleepersWithMorningWithoutTouchingTheTime() throws Exception {
        try (Harness h = new Harness(plan(DOUBLE), root)) {
            floor();
            ContentFurnitureInstance bed = placed(h, 2, 2, 180, KEY);
            List<Occurrence> seen = subscribe(h);
            Sleeper ann = liesOn(h, bed, seen);
            long time = world.getFullTime();
            call(new org.bukkit.event.world.TimeSkipEvent(world, org.bukkit.event.world.TimeSkipEvent.SkipReason.NIGHT_SKIP, 1000));
            assertEquals(List.of(Kind.BED_LEFT), kinds(seen));
            assertEquals(Optional.of(Release.MORNING), seen.get(0).occupancy().orElseThrow().reason());
            assertFalse(h.furniture.beds().holds(ann.getUniqueId()));
            assertEquals(time, world.getFullTime(), "the time is vanilla's");
            // Content's own skip (a CUSTOM skip) and a command's wake no one.
            seen.clear();
            Sleeper bea = liesOn(h, bed, seen);
            call(new org.bukkit.event.world.TimeSkipEvent(world, org.bukkit.event.world.TimeSkipEvent.SkipReason.COMMAND, 1000));
            assertTrue(seen.isEmpty());
            assertTrue(h.furniture.beds().lying(bea.getUniqueId()));
        }
    }

    // ---- Fixtures.

    private static String bed(int x, boolean skipNight, boolean resetPhantoms) {
        return "{\"x\":" + x + ",\"y\":0,\"z\":0,\"facing\":4,\"skipNight\":" + skipNight + ",\"resetPhantoms\":" + resetPhantoms + "}";
    }

    private static String bedded(String profile, String beds) {
        return profile.substring(0, profile.length() - 1) + ",\"beds\":[" + beds + "]}";
    }

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    private static ContentPlan withChair(String config) throws Exception {
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(config)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(CHAIR_KEY, CHAIR))));
    }

    private List<Occurrence> subscribe(Harness h) {
        List<Occurrence> seen = new ArrayList<>();
        for (Kind kind : Kind.values()) {
            if (kind == Kind.INTERACTED || kind == Kind.PLACED) continue;
            h.furniture.events().subscribe(kind, ITEM, seen::add);
        }
        return seen;
    }

    private static List<Kind> kinds(List<Occurrence> seen) { return seen.stream().map(Occurrence::kind).toList(); }

    /** A new player lying on the bed through the contract: exactly one BED_ENTERED. */
    private Sleeper liesOn(Harness h, ContentFurnitureInstance bed, List<Occurrence> seen) {
        Sleeper sleeper = visitor(2, 2);
        Rested rested = drive(h, request(h, sleeper, bed, OptionalInt.empty()));
        assertEquals(AbilityOutcome.APPLIED, rested.outcome(), rested.detail());
        assertEquals(List.of(Kind.BED_ENTERED), kinds(seen));
        assertEquals(rested.interactionId().orElseThrow(), seen.get(0).occupancy().orElseThrow().interactionId());
        seen.clear();
        return sleeper;
    }

    /** Standing on solid ground at a cell of its own, outside the furniture, beside it. */
    private void standsBeside(Player player, ContentFurnitureInstance bed, String cause) {
        Location at = player.getLocation();
        assertEquals(64, at.getY(), cause + ": standing, not lying");
        assertEquals(0.5, at.getX() - at.getBlockX(), cause);
        BlockPosition feet = at(at.getBlockX(), 64, at.getBlockZ());
        assertFalse(bed.cells().contains(feet), cause + ": outside the bed");
        assertTrue(Math.abs(at.getBlockX() - 2.5) <= 3 && Math.abs(at.getBlockZ() - 2) <= 2, cause + ": beside it");
    }

    private void floor() {
        for (int x = 0; x <= 12; x++) for (int z = 0; z <= 12; z++) block(at(x, 63, z)).setType(Material.STONE);
    }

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
        assertTrue(h.furniture.usable(instance.instanceId()));
        return instance;
    }

    private EffectOperation<Rested> request(Harness h, Player player, ContentFurnitureInstance instance, OptionalInt bed) {
        return h.furniture.bedRequests().request(new FurnitureBedContract.Request(player.getUniqueId(), instance.instanceId(),
            new RuntimeResourceReference("theatron:item", instance.itemKey()), bed));
    }

    private static CompletableFuture<Rested> future(EffectOperation<Rested> operation) {
        return operation.getCompletion().toCompletableFuture();
    }

    private static Rested now(EffectOperation<Rested> operation) {
        CompletableFuture<Rested> future = future(operation);
        assertTrue(future.isDone(), "answered inside the call");
        return future.join();
    }

    private static Rested drive(Harness h, EffectOperation<Rested> operation) {
        CompletableFuture<Rested> future = future(operation);
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone(), "the player lay down within a few ticks");
        return future.join();
    }

    private static FurnitureSeatContract.Seated driveSeat(Harness h, EffectOperation<FurnitureSeatContract.Seated> operation) {
        CompletableFuture<FurnitureSeatContract.Seated> future = operation.getCompletion().toCompletableFuture();
        for (int tick = 0; tick < 4 && !future.isDone(); tick++) h.tick();
        assertTrue(future.isDone());
        return future.join();
    }

    /** Standing two cells south of the cell, facing it. */
    private Sleeper visitor(int x, int z) {
        Sleeper player = new Sleeper(server, "sleeper" + (++players));
        server.addPlayer(player);
        player.teleport(new Location(world, x + 0.5, 64, z + 2.5, 180, 0));
        return player;
    }

    /** The player's next action bar is this line (after the warning mark every feedback line carries). */
    private static void assertTold(PlayerMock player, String line) {
        Component bar = player.nextActionBar();
        assertTrue(bar != null, "the player was told " + line);
        String told = PlainTextComponentSerializer.plainText().serialize(bar);
        assertTrue(told.endsWith(line), told);
    }

    private PlayerInteractEvent useBarrier(Player player, Block barrier) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), barrier,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private PlayerInteractEvent leftClick(Player player, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    /** A player whose "sleeping ignored" flag is kept (not every lane's MockBukkit keeps it). */
    static final class Sleeper extends PlayerMock {
        private boolean ignored;

        Sleeper(ServerMock server, String name) { super(server, name, UUID.randomUUID()); }

        @Override public boolean isSleepingIgnored() { return ignored; }

        @Override public void setSleepingIgnored(boolean ignored) { this.ignored = ignored; }
    }

    /** The presentation as the runtime drives it: who lies where, head which way, and how often each rose. */
    static final class RecordingPresentation implements BedPresentation {
        final Map<UUID, Block> lying = new HashMap<>();
        final Map<UUID, BlockFace> heads = new HashMap<>();
        final Map<UUID, Integer> rises = new HashMap<>();
        final List<UUID[]> shown = new ArrayList<>();

        @Override public void lie(Player sleeper, Block cell, BlockFace headFacing) {
            lying.put(sleeper.getUniqueId(), cell);
            heads.put(sleeper.getUniqueId(), headFacing);
        }

        @Override public void show(Player viewer, Player sleeper) { shown.add(new UUID[] {viewer.getUniqueId(), sleeper.getUniqueId()}); }

        @Override public void rise(Player sleeper) {
            assertNotEquals(null, lying.remove(sleeper.getUniqueId()), "only a sleeper rises");
            rises.merge(sleeper.getUniqueId(), 1, Integer::sum);
        }

        @Override public void close() {}
    }

    private final class Harness implements AutoCloseable {
        final Plugin owner = MockBukkit.createMockPlugin("TheatronFurnitureBeds" + (++harnesses));
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain(owner);
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final ContentFurnitureRuntime furniture;
        final RecordingPresentation presentation = new RecordingPresentation();
        final List<Listener> listeners = new ArrayList<>();
        private boolean stopped;

        Harness(ContentPlan plan, Path directory) { this(plan, directory, true); }

        Harness(ContentPlan plan, Path directory, boolean packetEvents) {
            active = new ActiveContentRuntime(items, plan);
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER);
            blocks.share(furniture);
            if (packetEvents) furniture.beds().usePresentation(presentation);
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.add(new BukkitContentFurnitureSeatListener(furniture.seats()));
            listeners.add(new BukkitContentFurnitureBedListener(furniture.beds()));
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
