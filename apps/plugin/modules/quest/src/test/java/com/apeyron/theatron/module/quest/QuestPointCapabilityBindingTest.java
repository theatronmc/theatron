package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointMembershipTransition;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class QuestPointCapabilityBindingTest {
    @Test void bindsLateAtExactlyFourBlocksAndReleasesTheOldRuntime() {
        FakeCapabilities capabilities = new FakeCapabilities();
        FakePoints first = new FakePoints();
        FakePoints second = new FakePoints();
        List<String> entries = new ArrayList<>();
        Registration binding = QuestPointCapabilityBinding.bind(capabilities,
            (playerId, pointKey, causationId) -> entries.add(playerId + ":" + pointKey));
        UUID playerId = UUID.randomUUID();

        capabilities.available(first);
        assertEquals(4, first.radius);
        first.enter(playerId, "point:fontana");
        capabilities.available(second);
        first.enter(playerId, "point:ignored");
        second.enter(playerId, "point:torre");
        capabilities.unavailable();
        second.enter(playerId, "point:ignored-too");
        binding.close();

        assertEquals(List.of(playerId + ":point:fontana", playerId + ":point:torre"), entries);
    }

    private static final class FakeCapabilities implements CapabilityRegistry {
        private Consumer<WorldPointRuntime> available;
        private Runnable unavailable;
        @Override public <T> Registration provide(Capability<T> capability, T implementation) { throw new UnsupportedOperationException(); }
        @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
        @Override public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
            this.available = value -> available.accept(capability.type().cast(value));
            this.unavailable = unavailable;
            return () -> { this.available = null; this.unavailable = null; };
        }
        @Override public Set<String> availableIds() { return Set.of(); }
        void available(WorldPointRuntime points) { available.accept(points); }
        void unavailable() { unavailable.run(); }
    }

    private static final class FakePoints implements WorldPointRuntime {
        private Consumer<WorldPointMembershipTransition> listener = ignored -> {};
        private int radius;
        @Override public void replaceAll(List<WorldPoint> points) {}
        @Override public List<WorldPoint> snapshot() { return List.of(); }
        @Override public Registration onMembership(int radius, Consumer<WorldPointMembershipTransition> listener) {
            this.radius = radius;
            this.listener = listener;
            return () -> this.listener = ignored -> {};
        }
        void enter(UUID playerId, String key) {
            listener.accept(new WorldPointMembershipTransition(playerId, Set.of(key), Set.of(key), Set.of()));
        }
    }
}
