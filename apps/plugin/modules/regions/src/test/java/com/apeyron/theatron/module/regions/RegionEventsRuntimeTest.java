package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RegionEventsContract;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipTransition;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class RegionEventsRuntimeTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final UUID WORLD = UUID.randomUUID();
    private static RuntimeResourceReference ref(String key) {
        return new RuntimeResourceReference("theatron:region", key);
    }
    private static MembershipTransition transition(MembershipCause cause, Set<String> entered, Set<String> exited) {
        return new MembershipTransition(PLAYER, new RegionProvider.Position("world", -16, 64, 0),
            entered, entered, exited, cause);
    }
    private static RegionEventsRuntime runtime(java.util.function.Function<String, String> identities,
                                               java.util.function.Function<String, UUID> worlds,
                                               AtomicBoolean thread) {
        return new RegionEventsRuntime(identities, worlds, thread::get, Logger.getLogger("region-events-test"));
    }

    @Test void exactReferencesFollowActiveIdentityAndPreserveEventTimeValues() {
        var identities = new HashMap<String, String>();
        identities.put("square", "direct:placement/square");
        var events = runtime(identities::get, name -> WORLD, new AtomicBoolean(true));
        var seen = new ArrayList<RegionEventsContract.Occurrence>();
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), seen::add);
        events.subscribe(RegionEventsContract.Kind.EXIT, ref("direct:placement/square"), event -> {
            seen.add(event);
            identities.put("square", "scenario:revision/direct:placement/square");
        });
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("scenario:revision/direct:placement/square"), seen::add);
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of("square")));
        assertEquals(List.of(RegionEventsContract.Kind.EXIT, RegionEventsContract.Kind.ENTER),
            seen.stream().map(RegionEventsContract.Occurrence::kind).toList());
        var first = seen.getFirst();
        assertEquals(PLAYER, first.playerId());
        assertEquals(WORLD, first.position().worldId());
        assertEquals(-16, first.position().x());
        assertEquals(64, first.position().y());
        assertEquals(0, first.position().z());
        identities.put("square", "scenario:revision/direct:placement/square");
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(3, seen.size());
        assertEquals(ref("scenario:revision/direct:placement/square"), seen.getLast().region());
        assertEquals(ref("direct:placement/square"), first.region());
        identities.clear();
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(3, seen.size(), "retired authored identity must not fall back to an unqualified key");
    }

    @Test void lifecycleInsideAndUnavailableWorldsNeverEmitGameplay() {
        var available = new AtomicBoolean(true);
        var events = runtime(key -> "direct:placement/square", name -> available.get() ? WORLD : null, new AtomicBoolean(true));
        var seen = new ArrayList<RegionEventsContract.Occurrence>();
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), seen::add);
        for (var cause : MembershipCause.values()) {
            if (cause != MembershipCause.OBSERVATION)
                events.membership(transition(cause, Set.of("square"), Set.of("square")));
        }
        events.membership(transition(MembershipCause.OBSERVATION, Set.of(), Set.of()));
        available.set(false);
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertTrue(seen.isEmpty());
        available.set(true);
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(1, seen.size());
    }

    @Test void subscriptionsAreIndependentBoundedAndRequireTheServerThread() {
        var thread = new AtomicBoolean(true);
        var events = runtime(key -> "direct:placement/square", name -> WORLD, thread);
        var seen = new ArrayList<RegionEventsContract.Occurrence>();
        Consumer<RegionEventsContract.Occurrence> listener = seen::add;
        var registrations = new ArrayList<Registration>();
        for (int i = 0; i < RegionEventsRuntime.MAX_SUBSCRIPTIONS; i++)
            registrations.add(events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), listener));
        assertThrows(IllegalStateException.class,
            () -> events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), listener));
        registrations.getFirst().close(); registrations.getFirst().close();
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(RegionEventsRuntime.MAX_SUBSCRIPTIONS - 1, seen.size());
        thread.set(false);
        assertThrows(IllegalStateException.class, () -> registrations.getLast().close());
        assertThrows(IllegalStateException.class, () -> events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of())));
        assertThrows(IllegalStateException.class,
            () -> events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), listener));
        thread.set(true);
        events.close();
        assertThrows(IllegalStateException.class,
            () -> events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), listener));
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(RegionEventsRuntime.MAX_SUBSCRIPTIONS - 1, seen.size());
        assertThrows(IllegalArgumentException.class, () -> new RegionEventsContract.Occurrence(
            RegionEventsContract.Kind.ENTER, PLAYER, new RuntimeResourceReference("theatron:item", "item"), seen.getFirst().position()));
    }

    @Test void cancellationAndShutdownDuringDispatchPreventLaterCallbacksAndFailuresAreIsolated() {
        var events = runtime(key -> "direct:placement/square", name -> WORLD, new AtomicBoolean(true));
        var seen = new ArrayList<String>();
        Registration[] cancelled = new Registration[1];
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), event -> {
            cancelled[0].close(); throw new IllegalStateException("isolated failure");
        });
        cancelled[0] = events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), event -> seen.add("cancelled"));
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), event -> { seen.add("close"); events.close(); });
        events.subscribe(RegionEventsContract.Kind.ENTER, ref("direct:placement/square"), event -> seen.add("after-close"));
        events.membership(transition(MembershipCause.OBSERVATION, Set.of("square"), Set.of()));
        assertEquals(List.of("close"), seen);
    }
}
