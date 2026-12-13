package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.sk89q.worldedit.math.BlockVector3;
import com.sk89q.worldedit.math.BlockVector2;
import com.sk89q.worldguard.protection.regions.ProtectedCuboidRegion;
import com.sk89q.worldguard.protection.regions.ProtectedPolygonalRegion;
import com.sk89q.worldguard.protection.flags.StateFlag;
import com.sk89q.worldguard.protection.flags.StringFlag;
import com.sk89q.worldguard.protection.flags.Flags;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class WorldGuardRegionProviderTest {
    @TempDir
    Path temp;

    @Test
    void nativeAuthorizationDeniesOnlyAnEffectiveWorldGuardDenial() {
        assertEquals(true, WorldGuardRegionProvider.nativeStateAllows(null));
        assertEquals(true, WorldGuardRegionProvider.nativeStateAllows(StateFlag.State.ALLOW));
        assertEquals(false, WorldGuardRegionProvider.nativeStateAllows(StateFlag.State.DENY));
    }

    @Test
    void nativeBoundaryScopeKeepsExternalRegionsAndOnlyTheTransitioningManagedRegions() {
        assertEquals(true, WorldGuardRegionProvider.includeForNativeScope(null, java.util.Set.of("entering")));
        assertEquals(true, WorldGuardRegionProvider.includeForNativeScope("entering", java.util.Set.of("entering")));
        assertEquals(false, WorldGuardRegionProvider.includeForNativeScope(
            "already-inside", java.util.Set.of("entering")));
    }

    @Test
    void materializerPermissionSurfaceMatchesTheTwentyThreeActorControlledRules() {
        assertEquals(java.util.Set.of(
            RegionPolicy.StateRule.ENTRY,
            RegionPolicy.StateRule.EXIT,
            RegionPolicy.StateRule.ENDER_PEARL,
            RegionPolicy.StateRule.CHORUS_TELEPORT,
            RegionPolicy.StateRule.EXIT_VIA_TELEPORT,
            RegionPolicy.StateRule.BUILD,
            RegionPolicy.StateRule.BLOCK_BREAK,
            RegionPolicy.StateRule.BLOCK_PLACE,
            RegionPolicy.StateRule.USE,
            RegionPolicy.StateRule.INTERACT,
            RegionPolicy.StateRule.CHEST_ACCESS,
            RegionPolicy.StateRule.ITEM_DROP,
            RegionPolicy.StateRule.ITEM_PICKUP,
            RegionPolicy.StateRule.SLEEP,
            RegionPolicy.StateRule.RIDE,
            RegionPolicy.StateRule.VEHICLE_PLACE,
            RegionPolicy.StateRule.VEHICLE_DESTROY,
            RegionPolicy.StateRule.RESPAWN_ANCHORS,
            RegionPolicy.StateRule.PVP,
            RegionPolicy.StateRule.DAMAGE_ANIMALS,
            RegionPolicy.StateRule.POTION_SPLASH,
            RegionPolicy.StateRule.SEND_CHAT,
            RegionPolicy.StateRule.RECEIVE_CHAT
        ), RegionMaterializer.permissionRules());
    }

    @Test
    void managedIdsAreStableNamespacedAndSafeForWorldGuard() {
        assertEquals(
            "theatron__town_square",
            WorldGuardRegionProvider.managedId("Town Square"));
        assertEquals(
            "theatron__region_596f4162",
            WorldGuardRegionProvider.managedId("***"));
    }

    @Test
    void reloadsDurableOwnershipAndExpectedRevisionWithoutTrustingThePrefix() throws Exception {
        Path ledger = temp.resolve("managed-regions.properties");
        Files.writeString(ledger, "town=theatron__town\\tworld\\texpected-r1\n");

        WorldGuardRegionProvider provider = new WorldGuardRegionProvider(ledger.toFile());

        assertEquals("town", provider.authoredKey("theatron__town", "world"));
        assertEquals(null, provider.authoredKey("theatron__town", "world_nether"));
        assertEquals(null, provider.authoredKey("theatron__prefix_only", "world"));
        assertEquals(false, provider.drifted("theatron__town", "world", "expected-r1"));
        assertEquals(true, provider.drifted("theatron__town", "world", "manual-edit"));
        assertEquals(false, provider.drifted("theatron__town", "world_nether", "manual-edit"));
    }

    @Test
    void refusesAnOversizedCatalogAtomicallyInsteadOfTruncatingIt() {
        List<com.apeyron.theatron.api.region.RegionProvider.ObservedRegion> regions = new ArrayList<>();
        for (int index = 0; index < 513; index++) regions.add(new com.apeyron.theatron.api.region.RegionProvider.ObservedRegion(
            "external-" + index, "world", com.apeyron.theatron.api.region.RegionProvider.ObservedType.POLYGON,
            com.apeyron.theatron.api.region.RegionProvider.Ownership.EXTERNAL,
            null, false,
            List.of(new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(8, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 8)),
            com.apeyron.theatron.api.region.RegionProvider.VerticalBounds.fullHeight(), true, 0, null,
            com.apeyron.theatron.api.region.RegionProvider.Domain.empty(), java.util.Map.of(), "r"));
        var snapshot = new com.apeyron.theatron.api.region.RegionProvider.CatalogSnapshot(
            "world", "oversized", regions, List.of());

        assertEquals("Region catalog exceeds 512 Regions", WorldGuardRegionIntegration.refusal(snapshot));
    }

    @Test
    void refusesOversizedFieldsInsteadOfSilentlyTruncatingThem() {
        var region = new com.apeyron.theatron.api.region.RegionProvider.ObservedRegion(
            "external", "world", com.apeyron.theatron.api.region.RegionProvider.ObservedType.POLYGON,
            com.apeyron.theatron.api.region.RegionProvider.Ownership.EXTERNAL, null, false,
            List.of(new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(8, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 8)),
            com.apeyron.theatron.api.region.RegionProvider.VerticalBounds.fullHeight(), true, 0, null,
            com.apeyron.theatron.api.region.RegionProvider.Domain.empty(),
            java.util.Map.of("custom", new com.apeyron.theatron.api.region.RegionProvider.ObservedFlag(
                "string", "x".repeat(501))), "r");

        assertEquals("Region external exceeds flag field bounds", WorldGuardRegionIntegration.refusal(
            new com.apeyron.theatron.api.region.RegionProvider.CatalogSnapshot(
                "world", "catalog", List.of(region), List.of())));
    }

    @Test
    void expandsWorldGuardCuboidExtremaIntoAFourCornerFootprint() {
        var cuboid = new ProtectedCuboidRegion("market",
            BlockVector3.at(20, -64, 40), BlockVector3.at(4, 319, 8));

        assertEquals(List.of(
            new com.apeyron.theatron.api.region.RegionProvider.Vertex(4, 8),
            new com.apeyron.theatron.api.region.RegionProvider.Vertex(20, 8),
            new com.apeyron.theatron.api.region.RegionProvider.Vertex(20, 40),
            new com.apeyron.theatron.api.region.RegionProvider.Vertex(4, 40)
        ), WorldGuardRegionProvider.cuboidFootprint(cuboid));
    }

    @Test
    void preservesPublicWorldGuardFlagTypesAlongsideValues() {
        assertEquals("state", WorldGuardRegionProvider.flagType(new StateFlag("pvp", false)));
        assertEquals("string", WorldGuardRegionProvider.flagType(new StringFlag("greeting")));
    }

    @Test
    void mapsEveryCuratedStateRuleToTheExactWorldGuardFlagAndAllThreeStates() {
        Map<RegionPolicy.StateRule, String> expected = Map.ofEntries(
            Map.entry(RegionPolicy.StateRule.PVP, "pvp"),
            Map.entry(RegionPolicy.StateRule.BUILD, "build"),
            Map.entry(RegionPolicy.StateRule.BLOCK_BREAK, "block-break"),
            Map.entry(RegionPolicy.StateRule.BLOCK_PLACE, "block-place"),
            Map.entry(RegionPolicy.StateRule.USE, "use"),
            Map.entry(RegionPolicy.StateRule.INTERACT, "interact"),
            Map.entry(RegionPolicy.StateRule.CHEST_ACCESS, "chest-access"),
            Map.entry(RegionPolicy.StateRule.ITEM_DROP, "item-drop"),
            Map.entry(RegionPolicy.StateRule.ITEM_PICKUP, "item-pickup"),
            Map.entry(RegionPolicy.StateRule.EXP_DROPS, "exp-drops"),
            Map.entry(RegionPolicy.StateRule.SLEEP, "sleep"),
            Map.entry(RegionPolicy.StateRule.RIDE, "ride"),
            Map.entry(RegionPolicy.StateRule.VEHICLE_PLACE, "vehicle-place"),
            Map.entry(RegionPolicy.StateRule.VEHICLE_DESTROY, "vehicle-destroy"),
            Map.entry(RegionPolicy.StateRule.RESPAWN_ANCHORS, "respawn-anchors"),
            Map.entry(RegionPolicy.StateRule.FALL_DAMAGE, "fall-damage"),
            Map.entry(RegionPolicy.StateRule.DAMAGE_ANIMALS, "damage-animals"),
            Map.entry(RegionPolicy.StateRule.INVINCIBILITY, "invincible"),
            Map.entry(RegionPolicy.StateRule.POTION_SPLASH, "potion-splash"),
            Map.entry(RegionPolicy.StateRule.MOB_SPAWNING, "mob-spawning"),
            Map.entry(RegionPolicy.StateRule.MOB_DAMAGE, "mob-damage"),
            Map.entry(RegionPolicy.StateRule.TNT, "tnt"),
            Map.entry(RegionPolicy.StateRule.CREEPER_EXPLOSION, "creeper-explosion"),
            Map.entry(RegionPolicy.StateRule.GHAST_FIREBALL, "ghast-fireball"),
            Map.entry(RegionPolicy.StateRule.OTHER_EXPLOSION, "other-explosion"),
            Map.entry(RegionPolicy.StateRule.WITHER_DAMAGE, "wither-damage"),
            Map.entry(RegionPolicy.StateRule.ENDERMAN_GRIEF, "enderman-grief"),
            Map.entry(RegionPolicy.StateRule.FIRE_SPREAD, "fire-spread"),
            Map.entry(RegionPolicy.StateRule.LAVA_FIRE, "lava-fire"),
            Map.entry(RegionPolicy.StateRule.WATER_FLOW, "water-flow"),
            Map.entry(RegionPolicy.StateRule.LAVA_FLOW, "lava-flow"),
            Map.entry(RegionPolicy.StateRule.PISTONS, "pistons"),
            Map.entry(RegionPolicy.StateRule.LIGHTNING, "lightning"),
            Map.entry(RegionPolicy.StateRule.CROP_GROWTH, "crop-growth"),
            Map.entry(RegionPolicy.StateRule.LEAF_DECAY, "leaf-decay"),
            Map.entry(RegionPolicy.StateRule.ICE_FORM, "ice-form"),
            Map.entry(RegionPolicy.StateRule.ICE_MELT, "ice-melt"),
            Map.entry(RegionPolicy.StateRule.SNOW_FALL, "snow-fall"),
            Map.entry(RegionPolicy.StateRule.SNOW_MELT, "snow-melt"),
            Map.entry(RegionPolicy.StateRule.ENTRY, "entry"),
            Map.entry(RegionPolicy.StateRule.EXIT, "exit"),
            Map.entry(RegionPolicy.StateRule.ENDER_PEARL, "enderpearl"),
            Map.entry(RegionPolicy.StateRule.CHORUS_TELEPORT, "chorus-fruit-teleport"),
            Map.entry(RegionPolicy.StateRule.EXIT_VIA_TELEPORT, "exit-via-teleport"),
            Map.entry(RegionPolicy.StateRule.HEALTH_REGEN, "natural-health-regen"),
            Map.entry(RegionPolicy.StateRule.HUNGER_DRAIN, "natural-hunger-drain"),
            Map.entry(RegionPolicy.StateRule.SEND_CHAT, "send-chat"),
            Map.entry(RegionPolicy.StateRule.RECEIVE_CHAT, "receive-chat")
        );

        assertEquals(RegionPolicy.StateRule.values().length, expected.size());
        assertEquals(expected.keySet(), WorldGuardRegionProvider.stateFlags().keySet());
        expected.forEach((rule, name) -> {
            StateFlag flag = WorldGuardRegionProvider.stateFlags().get(rule);
            assertEquals(name, flag.getName(), rule.name());
            ProtectedPolygonalRegion allowed = polygon("allow-" + name);
            WorldGuardRegionProvider.applyPolicy(allowed,
                neutralPolicyWith(rule, RegionPolicy.State.ALLOW));
            assertEquals(StateFlag.State.ALLOW, allowed.getFlag(flag), rule.name());
            ProtectedPolygonalRegion denied = polygon("deny-" + name);
            WorldGuardRegionProvider.applyPolicy(denied,
                neutralPolicyWith(rule, RegionPolicy.State.DENY));
            assertEquals(StateFlag.State.DENY, denied.getFlag(flag), rule.name());
            ProtectedPolygonalRegion inherited = polygon("inherit-" + name);
            WorldGuardRegionProvider.applyPolicy(inherited,
                RegionPolicy.neutral());
            assertEquals(null, inherited.getFlag(flag), rule.name());
        });
    }

    @Test
    void projectsEveryTypedCuratedSettingWithExactUnitsAndMessages() {
        var messages = new java.util.EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message>(
            RegionPolicy.MessageRule.class);
        messages.put(RegionPolicy.MessageRule.DENY_MESSAGE, RegionPolicy.Message.custom("No"));
        messages.put(RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE, RegionPolicy.Message.silent());
        messages.put(RegionPolicy.MessageRule.EXIT_DENY_MESSAGE, RegionPolicy.Message.custom("Stay"));
        messages.put(RegionPolicy.MessageRule.ENTRY_TITLE, RegionPolicy.Message.custom("Welcome"));
        messages.put(RegionPolicy.MessageRule.ENTRY_SUBTITLE, RegionPolicy.Message.custom("Inside"));
        messages.put(RegionPolicy.MessageRule.EXIT_TITLE, RegionPolicy.Message.custom("Goodbye"));
        messages.put(RegionPolicy.MessageRule.EXIT_SUBTITLE, RegionPolicy.Message.custom("Outside"));
        RegionPolicy policy = new RegionPolicy(Map.of(), RegionPolicy.GameMode.ADVENTURE,
            RegionPolicy.Weather.THUNDER,
            RegionPolicy.EntitySet.custom(List.of()),
            new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.DAMAGE, 1.5, 4, 2),
            new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.FEED, 3, 5, 18), messages);
        ProtectedPolygonalRegion region = polygon("typed-settings");

        WorldGuardRegionProvider.applyPolicy(region,
            policy);

        assertEquals("adventure", region.getFlag(Flags.GAME_MODE).id().replace("minecraft:", ""));
        assertEquals("thunder_storm", region.getFlag(Flags.WEATHER_LOCK).id().replace("minecraft:", ""));
        assertEquals(java.util.Set.of(), region.getFlag(Flags.DENY_SPAWN));
        assertEquals(4, region.getFlag(Flags.HEAL_DELAY));
        assertEquals(-3, region.getFlag(Flags.HEAL_AMOUNT));
        assertEquals(4d, region.getFlag(Flags.MIN_HEAL));
        assertEquals(5, region.getFlag(Flags.FEED_DELAY));
        assertEquals(3, region.getFlag(Flags.FEED_AMOUNT));
        assertEquals(18, region.getFlag(Flags.MAX_FOOD));
        assertEquals("No", region.getFlag(Flags.DENY_MESSAGE));
        assertEquals("", region.getFlag(Flags.ENTRY_DENY_MESSAGE));
        assertEquals("Stay", region.getFlag(Flags.EXIT_DENY_MESSAGE));
        assertEquals("Welcome\nInside", region.getFlag(Flags.GREET_TITLE));
        assertEquals("Goodbye\nOutside", region.getFlag(Flags.FAREWELL_TITLE));
    }

    @Test
    void preservesTypedInheritanceAndRejectsUnknownEntityTypes() {
        ProtectedPolygonalRegion inherited = polygon("typed-inheritance");
        WorldGuardRegionProvider.applyPolicy(inherited,
            RegionPolicy.neutral());
        assertEquals(Map.of(), inherited.getFlags());

        assertEquals(java.util.Set.of("minecraft:creeper", "minecraft:zombie"),
            WorldGuardRegionProvider.resolveEntityIds(
                RegionPolicy.EntitySet.custom(List.of("minecraft:creeper", "minecraft:zombie")),
                id -> id));
        assertThrows(IllegalStateException.class, () -> WorldGuardRegionProvider.resolveEntityIds(
            RegionPolicy.EntitySet.custom(List.of("minecraft:not_a_real_entity")), id -> null));
    }

    @Test
    void projectsEveryGameModeWeatherAndPeriodicMode() {
        Map<RegionPolicy.GameMode, String> gameModes = Map.of(
            RegionPolicy.GameMode.SURVIVAL, "survival",
            RegionPolicy.GameMode.ADVENTURE, "adventure",
            RegionPolicy.GameMode.CREATIVE, "creative",
            RegionPolicy.GameMode.SPECTATOR, "spectator");
        gameModes.forEach((mode, expected) -> {
            ProtectedPolygonalRegion region = polygon("mode-" + expected);
            WorldGuardRegionProvider.applyPolicy(region,
                typedPolicy(mode, RegionPolicy.Weather.INHERIT,
                    RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited()));
            assertEquals(expected, region.getFlag(Flags.GAME_MODE).id().replace("minecraft:", ""));
        });

        Map<RegionPolicy.Weather, String> weather = Map.of(
            RegionPolicy.Weather.CLEAR, "clear",
            RegionPolicy.Weather.RAIN, "rain",
            RegionPolicy.Weather.THUNDER, "thunder_storm");
        weather.forEach((mode, expected) -> {
            ProtectedPolygonalRegion region = polygon("weather-" + expected);
            WorldGuardRegionProvider.applyPolicy(region,
                typedPolicy(RegionPolicy.GameMode.INHERIT, mode,
                    RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited()));
            assertEquals(expected, region.getFlag(Flags.WEATHER_LOCK).id().replace("minecraft:", ""));
        });

        ProtectedPolygonalRegion disabled = polygon("periodic-disabled");
        WorldGuardRegionProvider.applyPolicy(disabled,
            typedPolicy(RegionPolicy.GameMode.INHERIT, RegionPolicy.Weather.INHERIT,
                RegionPolicy.PeriodicEffect.disabled(), RegionPolicy.PeriodicEffect.disabled()));
        assertEquals(0, disabled.getFlag(Flags.HEAL_DELAY));
        assertEquals(0, disabled.getFlag(Flags.FEED_DELAY));

        ProtectedPolygonalRegion positiveAndDrain = polygon("periodic-positive-drain");
        WorldGuardRegionProvider.applyPolicy(positiveAndDrain,
            typedPolicy(RegionPolicy.GameMode.INHERIT, RegionPolicy.Weather.INHERIT,
                new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.HEAL, 2.5, 6, 9),
                new RegionPolicy.PeriodicEffect(RegionPolicy.PeriodicMode.DRAIN, 2, 7, 3)));
        assertEquals(5, positiveAndDrain.getFlag(Flags.HEAL_AMOUNT));
        assertEquals(18d, positiveAndDrain.getFlag(Flags.MAX_HEAL));
        assertEquals(-2, positiveAndDrain.getFlag(Flags.FEED_AMOUNT));
        assertEquals(3, positiveAndDrain.getFlag(Flags.MIN_FOOD));
    }

    @Test
    void linksProjectedParentsByAuthoredKeyRegardlessOfInputOrder() {
        var child = managed("child", "parent", 1);
        var parent = managed("parent", null, 0);
        Map<String, com.apeyron.theatron.api.region.RegionProvider.ManagedRegion> desired = new LinkedHashMap<>();
        desired.put(child.key(), child);
        desired.put(parent.key(), parent);
        ProtectedPolygonalRegion childPolygon = polygon("child");
        ProtectedPolygonalRegion parentPolygon = polygon("parent");
        Map<String, ProtectedPolygonalRegion> projected = Map.of(
            "child", childPolygon,
            "parent", parentPolygon);

        WorldGuardRegionProvider.linkParents(desired, projected);

        assertEquals(parentPolygon, childPolygon.getParent());
    }

    @Test
    void refusesInvalidParentGraphsBeforeLinkingProjectedRegions() {
        var child = managed("child", "missing", 1);
        assertThrows(IllegalStateException.class, () -> WorldGuardRegionProvider.linkParents(
            Map.of("child", child), Map.of("child", polygon("child"))));
    }

    @Test
    void marksOnlyTheThirdPartyFlagUnavailableWhenItCannotSerialize() {
        StringFlag hostile = new StringFlag("hostile") {
            @Override public Object marshal(String value) {
                throw new IllegalStateException("cannot marshal");
            }
        };
        assertEquals(
            new com.apeyron.theatron.api.region.RegionProvider.ObservedFlag(
                "unavailable", "serialization-unavailable"),
            WorldGuardRegionProvider.observedFlag("string", hostile, "value"));
    }

    @Test
    void resolvesIndependentChildTitleInheritanceBeforeJoiningTheWorldGuardValue() {
        var parentMessages = new java.util.EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message>(RegionPolicy.MessageRule.class);
        parentMessages.put(RegionPolicy.MessageRule.ENTRY_TITLE, RegionPolicy.Message.custom("Piazza"));
        parentMessages.put(RegionPolicy.MessageRule.ENTRY_SUBTITLE, RegionPolicy.Message.custom("Benvenuto"));
        var childMessages = new java.util.EnumMap<RegionPolicy.MessageRule, RegionPolicy.Message>(RegionPolicy.MessageRule.class);
        childMessages.put(RegionPolicy.MessageRule.ENTRY_TITLE, RegionPolicy.Message.custom("Bottega"));
        RegionPolicy parentPolicy = new RegionPolicy(Map.of(), RegionPolicy.GameMode.INHERIT,
            RegionPolicy.Weather.INHERIT, RegionPolicy.EntitySet.inherited(),
            RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited(), parentMessages);
        RegionPolicy childPolicy = new RegionPolicy(Map.of(), RegionPolicy.GameMode.INHERIT,
            RegionPolicy.Weather.INHERIT, RegionPolicy.EntitySet.inherited(),
            RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited(), childMessages);
        var parent = managed("parent", null, 0, parentPolicy);
        var child = managed("child", "parent", 1, childPolicy);
        Map<String, com.apeyron.theatron.api.region.RegionProvider.ManagedRegion> desired =
            Map.of("parent", parent, "child", child);
        assertEquals("Bottega\nBenvenuto",
            WorldGuardRegionProvider.effectiveTitleValue(child, desired, true));
    }

    @Test
    void acceptsOnlyPortablePlainTextWhenCopyingWorldGuardMessages() {
        assertEquals(true, WorldGuardRegionProvider.isPortablePlainText("Ingresso riservato"));
        assertEquals(false, WorldGuardRegionProvider.isPortablePlainText("&cIngresso riservato"));
        assertEquals(false, WorldGuardRegionProvider.isPortablePlainText("Ciao %name%"));
        assertEquals(false, WorldGuardRegionProvider.isPortablePlainText("<red>Stop</red>"));
        assertEquals(false, WorldGuardRegionProvider.isPortablePlainText("riga\nnuova"));
    }

    private static ProtectedPolygonalRegion polygon(String id) {
        return new ProtectedPolygonalRegion(id, List.of(
            BlockVector2.at(0, 0), BlockVector2.at(8, 0),
            BlockVector2.at(8, 8), BlockVector2.at(0, 8)), -64, 319);
    }

    private static RegionPolicy neutralPolicyWith(RegionPolicy.StateRule rule, RegionPolicy.State state) {
        return new RegionPolicy(Map.of(rule, state), RegionPolicy.GameMode.INHERIT,
            RegionPolicy.Weather.INHERIT, RegionPolicy.EntitySet.inherited(),
            RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited(), Map.of());
    }

    private static RegionPolicy typedPolicy(
        RegionPolicy.GameMode gameMode,
        RegionPolicy.Weather weather,
        RegionPolicy.PeriodicEffect health,
        RegionPolicy.PeriodicEffect hunger
    ) {
        return new RegionPolicy(Map.of(), gameMode, weather, RegionPolicy.EntitySet.inherited(),
            health, hunger, Map.of());
    }

    private static com.apeyron.theatron.api.region.RegionProvider.ManagedRegion managed(
        String key,
        String parentKey,
        int priority
    ) {
        return managed(key, parentKey, priority, RegionPolicy.neutral());
    }

    private static com.apeyron.theatron.api.region.RegionProvider.ManagedRegion managed(
        String key,
        String parentKey,
        int priority,
        RegionPolicy policy
    ) {
        return new com.apeyron.theatron.api.region.RegionProvider.ManagedRegion(
            key,
            "world",
            List.of(
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(8, 0),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(8, 8),
                new com.apeyron.theatron.api.region.RegionProvider.Vertex(0, 8)),
            com.apeyron.theatron.api.region.RegionProvider.VerticalBounds.fullHeight(),
            priority,
            parentKey,
            policy);
    }
}
