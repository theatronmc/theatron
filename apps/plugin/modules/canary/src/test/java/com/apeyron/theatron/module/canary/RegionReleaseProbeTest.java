package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionReleaseProbeTest {
    @Test
    void exercisesPolygonPolicyDurabilityCatalogAndMembershipThroughTheNeutralPort() {
        CapturingProvider provider = new CapturingProvider();

        RegionProvider.ApplyResult result = RegionReleaseProbe.run(provider);

        assertEquals(1, result.created());
        RegionProvider.ManagedRegion region = provider.deployment.regions().getFirst();
        assertEquals("release-probe:concave", region.key());
        assertEquals("world", region.world());
        assertEquals(5, region.vertices().size());
        assertTrue(region.verticalBounds().isFullHeight());
        assertEquals(11, region.priority());
        assertEquals(RegionPolicy.StateRule.values().length, region.policy().states().size());
        assertEquals(RegionPolicy.State.ALLOW,
            region.policy().state(RegionPolicy.StateRule.ENTRY));
        assertEquals(RegionPolicy.State.DENY,
            region.policy().state(RegionPolicy.StateRule.ITEM_DROP));
        assertEquals(RegionPolicy.GameMode.ADVENTURE, region.policy().gameMode());
        assertEquals(RegionPolicy.Weather.CLEAR, region.policy().weather());
        assertEquals(List.of("minecraft:creeper", "minecraft:zombie"),
            region.policy().denySpawn().entities());
        assertEquals(RegionProvider.Durability.DURABLE, RegionReleaseProbe.awaitDurability(provider).durability());
        assertTrue(RegionReleaseProbe.ready(provider, RegionReleaseProbe.INITIAL_PRIORITY));

        RegionProvider.ApplyResult replacement = RegionReleaseProbe.replace(provider);
        assertEquals(1, replacement.updated());
        assertEquals(RegionReleaseProbe.REPLACEMENT_PRIORITY, provider.deployment.regions().getFirst().priority());
        assertEquals(RegionProvider.Durability.DURABLE, RegionReleaseProbe.awaitDurability(provider).durability());
        assertTrue(RegionReleaseProbe.ready(provider, RegionReleaseProbe.REPLACEMENT_PRIORITY));
    }

    @Test
    void refusesReadinessWhenProviderMembershipDoesNotMatchTheProjectedPolygon() {
        CapturingProvider provider = new CapturingProvider();
        RegionReleaseProbe.run(provider);
        provider.membershipReady = false;

        assertFalse(RegionReleaseProbe.ready(provider, RegionReleaseProbe.INITIAL_PRIORITY));
    }

    private static final class CapturingProvider implements RegionProvider {
        private Deployment deployment;
        private boolean membershipReady = true;
        private boolean created;

        @Override
        public ApplyResult replace(Deployment deployment) {
            this.deployment = deployment;
            boolean wasCreated = created;
            created = true;
            return new ApplyResult(wasCreated ? 0 : 1, wasCreated ? 1 : 0, 0, Durability.PENDING, List.of());
        }

        @Override
        public ApplyResult awaitDurability() {
            return new ApplyResult(1, 0, 0, Durability.DURABLE, List.of());
        }

        @Override
        public List<String> containing(Position position) {
            return membershipReady && position.x() == 2 && position.z() == 2
                ? List.of("release-probe:concave") : List.of();
        }

        @Override
        public CatalogSnapshot catalog(String world) {
            ManagedRegion region = deployment.regions().getFirst();
            return new CatalogSnapshot(world, "probe", List.of(new ObservedRegion(
                "theatron__release-probe_concave", world, ObservedType.POLYGON,
                Ownership.MANAGED, RegionReleaseProbe.KEY, false,
                region.vertices(), new VerticalBounds(-64, 319), true,
                region.priority(), null, Domain.empty(),
                java.util.Map.of(
                    "pvp", new ObservedFlag("state", "deny"),
                    "build", new ObservedFlag("state", "deny"),
                    "entry", new ObservedFlag("state", "allow"),
                    "greeting-title", new ObservedFlag("string", "Release probe\nAll curated settings active")),
                "probe-region", region.policy())), List.of());
        }

        @Override public String describe() { return "fake"; }
    }
}
