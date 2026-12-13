package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class QuestRegionCapabilityBindingTest {
    @Test
    void subscribesWhenRegionsArriveLateAndReleasesTheMembershipListener() {
        FakeCapabilities capabilities = new FakeCapabilities();
        FakeRegions regions = new FakeRegions();
        List<String> entries = new ArrayList<>();
        Registration binding = QuestRegionCapabilityBinding.bind(capabilities,
            (playerId, regionKey, causationId) -> entries.add(playerId + ":" + regionKey));
        UUID playerId = UUID.randomUUID();

        capabilities.available(regions);
        regions.enter(playerId, "story:crypt");
        for (var cause : RuntimeRegionRuntime.MembershipCause.values()) {
            if (cause == RuntimeRegionRuntime.MembershipCause.OBSERVATION) continue;
            regions.listener.accept(new RuntimeRegionRuntime.MembershipTransition(
                playerId, null, Set.of("story:crypt"), Set.of("story:crypt"), Set.of(), cause));
        }
        capabilities.unavailable();
        regions.enter(playerId, "story:ignored");
        binding.close();

        assertEquals(List.of(playerId + ":story:crypt"), entries);
    }

    private static final class FakeCapabilities implements CapabilityRegistry {
        private Consumer<RuntimeRegionRuntime> available;
        private Runnable unavailable;
        @Override public <T> Registration provide(Capability<T> capability, T implementation) { throw new UnsupportedOperationException(); }
        @Override public <T> Optional<T> find(Capability<T> capability) { return Optional.empty(); }
        @Override public <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
            this.available = value -> available.accept(capability.type().cast(value));
            this.unavailable = unavailable;
            return () -> { this.available = null; this.unavailable = null; };
        }
        @Override public Set<String> availableIds() { return Set.of(); }
        void available(RuntimeRegionRuntime regions) { available.accept(regions); }
        void unavailable() { unavailable.run(); }
    }

    private static final class FakeRegions implements RuntimeRegionRuntime {
        private Consumer<MembershipTransition> listener = ignored -> {};
        @Override public void replaceAll(List<RuntimeRegion> regions) {}
        @Override public List<RuntimeRegion> snapshot() { return List.of(); }
        @Override public Registration onMembership(Consumer<MembershipTransition> listener) {
            this.listener = listener;
            return () -> this.listener = ignored -> {};
        }
        void enter(UUID playerId, String key) {
            listener.accept(new MembershipTransition(playerId, null, Set.of(key), Set.of(key), Set.of(), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION));
        }
    }
}
