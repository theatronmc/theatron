package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionPolicy;

import java.util.EnumMap;
import java.util.List;

/** Exact-provider release probe for polygon projection, durability, catalog and membership. */
final class RegionReleaseProbe {
    static final String KEY = "release-probe:concave";
    static final int INITIAL_PRIORITY = 11;
    static final int REPLACEMENT_PRIORITY = 12;
    private static final String WORLD = "world";
    private static final RegionPolicy POLICY = releasePolicy();
    private static final List<RegionProvider.Vertex> VERTICES = List.of(
        new RegionProvider.Vertex(0, 0),
        new RegionProvider.Vertex(8, 0),
        new RegionProvider.Vertex(8, 3),
        new RegionProvider.Vertex(3, 8),
        new RegionProvider.Vertex(0, 8)
    );

    private RegionReleaseProbe() {}

    static RegionProvider.ApplyResult run(RegionProvider provider) {
        RegionProvider.ManagedRegion region = new RegionProvider.ManagedRegion(
            KEY,
            WORLD,
            VERTICES,
            RegionProvider.VerticalBounds.fullHeight(),
            INITIAL_PRIORITY,
            null,
            POLICY
        );
        return provider.replace(new RegionProvider.Deployment(List.of(region)));
    }

    static RegionProvider.ApplyResult replace(RegionProvider provider) {
        RegionProvider.ManagedRegion region = new RegionProvider.ManagedRegion(
            KEY,
            WORLD,
            VERTICES,
            RegionProvider.VerticalBounds.fullHeight(),
            REPLACEMENT_PRIORITY,
            null,
            POLICY
        );
        return provider.replace(new RegionProvider.Deployment(List.of(region)));
    }

    static RegionProvider.ApplyResult awaitDurability(RegionProvider provider) {
        return provider.awaitDurability();
    }

    static boolean ready(RegionProvider provider, int expectedPriority) {
        RegionProvider.ObservedRegion observed = provider.catalog(WORLD).regions().stream()
            .filter(region -> region.ownership() == RegionProvider.Ownership.MANAGED)
            .filter(region -> region.vertices().equals(VERTICES))
            .findFirst()
            .orElse(null);
        if (observed == null
            || observed.type() != RegionProvider.ObservedType.POLYGON
            || observed.priority() != expectedPriority
            || !"deny".equals(flagValue(observed, "pvp"))
            || !"deny".equals(flagValue(observed, "build"))
            || !"allow".equals(flagValue(observed, "entry"))
            || !"Release probe\nAll curated settings active".equals(flagValue(observed, "greeting-title"))
            || !POLICY.equals(observed.policy())) {
            return false;
        }
        List<String> inside = provider.containing(new RegionProvider.Position(WORLD, 2, 80, 2));
        List<String> outside = provider.containing(new RegionProvider.Position(WORLD, 7, 80, 7));
        return inside.equals(List.of(KEY)) && outside.isEmpty();
    }

    private static String flagValue(RegionProvider.ObservedRegion region, String name) {
        RegionProvider.ObservedFlag flag = region.flags().get(name);
        return flag == null ? null : flag.value();
    }

    private static RegionPolicy releasePolicy() {
        EnumMap<RegionPolicy.StateRule, RegionPolicy.State> states =
            new EnumMap<>(RegionPolicy.StateRule.class);
        for (RegionPolicy.StateRule rule : RegionPolicy.StateRule.values()) {
            states.put(rule, rule == RegionPolicy.StateRule.ENTRY
                ? RegionPolicy.State.ALLOW : RegionPolicy.State.DENY);
        }
        EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message> messages =
            new EnumMap<>(RegionPolicy.MessageRule.class);
        messages.put(RegionPolicy.MessageRule.DENY_MESSAGE,
            RegionPolicy.Message.custom("Release probe denied"));
        messages.put(RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE,
            RegionPolicy.Message.custom("Cannot enter release probe"));
        messages.put(RegionPolicy.MessageRule.EXIT_DENY_MESSAGE,
            RegionPolicy.Message.custom("Cannot exit release probe"));
        messages.put(RegionPolicy.MessageRule.ENTRY_TITLE,
            RegionPolicy.Message.custom("Release probe"));
        messages.put(RegionPolicy.MessageRule.ENTRY_SUBTITLE,
            RegionPolicy.Message.custom("All curated settings active"));
        messages.put(RegionPolicy.MessageRule.EXIT_TITLE,
            RegionPolicy.Message.custom("Release probe exit"));
        messages.put(RegionPolicy.MessageRule.EXIT_SUBTITLE,
            RegionPolicy.Message.custom("All curated settings observed"));
        return new RegionPolicy(
            states,
            RegionPolicy.GameMode.ADVENTURE,
            RegionPolicy.Weather.CLEAR,
            RegionPolicy.EntitySet.custom(List.of("minecraft:creeper", "minecraft:zombie")),
            new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.HEAL, 1.5, 4, 8),
            new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.DRAIN, 2, 5, 4),
            messages
        );
    }
}
