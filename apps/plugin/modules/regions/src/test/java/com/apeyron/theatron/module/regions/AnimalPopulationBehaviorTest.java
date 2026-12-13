package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.bukkit.entity.Entity;
import org.bukkit.entity.EntityType;
import org.bukkit.entity.LivingEntity;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class AnimalPopulationBehaviorTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void disabledBreedingAndRoamingAreObservableAndRemovalCleansOwnership() {
        var world = MockBukkit.getMock().addSimpleWorld("animals-disabled");
        RegionRuntime runtime = runtime();
        runtime.replaceAll(List.of(region(world.getName(), false, false)));
        Entity animal = world.getEntities().stream()
            .filter(entity -> entity.getType() == EntityType.COW).findFirst().orElseThrow();

        assertTrue(runtime.animalBreedingDenied(animal));
        assertFalse(((LivingEntity) animal).hasAI());

        runtime.replaceAll(List.of());
        assertFalse(animal.isValid());
        assertFalse(runtime.animalBreedingDenied(animal));
    }

    @Test
    void enabledControlsPreserveBreedingAndConfineRoamingUntilShutdown() {
        var world = MockBukkit.getMock().addSimpleWorld("animals-enabled");
        RegionRuntime runtime = runtime();
        runtime.replaceAll(List.of(region(world.getName(), true, true)));
        Entity animal = world.getEntities().stream()
            .filter(entity -> entity.getType() == EntityType.COW).findFirst().orElseThrow();

        assertFalse(runtime.animalBreedingDenied(animal));
        assertTrue(((LivingEntity) animal).hasAI());
        animal.teleport(new Location(world, 80, 64, 80));
        runtime.tick();
        assertTrue(animal.getLocation().getBlockX() >= 0 && animal.getLocation().getBlockX() <= 8);
        assertTrue(animal.getLocation().getBlockZ() >= 0 && animal.getLocation().getBlockZ() <= 8);

        runtime.close();
        assertFalse(animal.isValid());
        assertFalse(runtime.animalBreedingDenied(animal));
    }

    @Test
    void movingTheRegionToAnotherWorldRemovesAnimalsFromThePreviousWorld() {
        var previousWorld = MockBukkit.getMock().addSimpleWorld("animals-previous-world");
        var nextWorld = MockBukkit.getMock().addSimpleWorld("animals-next-world");
        RegionRuntime runtime = runtime();
        runtime.replaceAll(List.of(region(previousWorld.getName(), true, true)));
        Entity previousAnimal = previousWorld.getEntities().stream()
            .filter(entity -> entity.getType() == EntityType.COW).findFirst().orElseThrow();

        runtime.replaceAll(List.of(region(nextWorld.getName(), true, true)));

        assertFalse(previousAnimal.isValid());
        assertTrue(nextWorld.getEntities().stream()
            .anyMatch(entity -> entity.getType() == EntityType.COW));
    }

    @Test
    void despawnOnExitRemovesAnEmptyPopulationAndRestoresItWhenAPlayerReturns() {
        var world = MockBukkit.getMock().addSimpleWorld("animals-occupancy");
        RegionRuntime runtime = runtime(new RectProvider(world.getName()));
        runtime.replaceAll(List.of(region(world.getName(), true, true, true)));

        assertFalse(hasCow(world));

        var player = MockBukkit.getMock().addPlayer("Animal keeper");
        player.teleport(new Location(world, 4, 64, 4));
        runtime.tick();
        assertTrue(hasCow(world));

        player.teleport(new Location(world, 20, 64, 20));
        runtime.tick();
        assertFalse(hasCow(world));
    }

    @Test
    void disablingDespawnOnExitKeepsAnimalsWhileTheRegionIsEmpty() {
        var world = MockBukkit.getMock().addSimpleWorld("animals-persistent");
        RegionRuntime runtime = runtime(new RectProvider(world.getName()));
        runtime.replaceAll(List.of(region(world.getName(), true, true, false)));

        runtime.tick();

        assertTrue(hasCow(world));
    }

    private static RuntimeRegion region(String world, boolean canBreed, boolean roams) {
        return region(world, canBreed, roams, false);
    }

    private static RuntimeRegion region(
        String world,
        boolean canBreed,
        boolean roams,
        boolean despawnOnExit
    ) {
        JsonObject config = new JsonObject();
        config.addProperty("animal", "cow");
        config.addProperty("count", 1);
        config.addProperty("canBreed", canBreed);
        config.addProperty("roams", roams);
        config.addProperty("despawnOnExit", despawnOnExit);
        return new RuntimeRegion(
            "direct:placement/" + "region:animals", "region:animals", world,
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(8, 0),
                new RuntimeRegion.Vertex(8, 8), new RuntimeRegion.Vertex(0, 8)),
            null, null, null, 0,
            List.of(new RuntimeRegion.RuntimeRegionModule("animals", "animal-population", config)), com.apeyron.theatron.api.region.RegionPolicy.neutral());
    }

    private static RegionRuntime runtime() {
        return runtime(new EmptyProvider());
    }

    private static RegionRuntime runtime(RegionProvider provider) {
        return new RegionRuntime(Logger.getLogger("test"),
            new RegionPopulator(Logger.getLogger("test"), () -> null), provider);
    }

    private static boolean hasCow(org.bukkit.World world) {
        return world.getEntities().stream().anyMatch(entity -> entity.getType() == EntityType.COW);
    }

    private static final class EmptyProvider implements RegionProvider {
        @Override public ApplyResult replace(Deployment deployment) { return durable(); }
        @Override public List<String> containing(Position position) { return List.of(); }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "animal-test"; }
        private static ApplyResult durable() {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
    }

    private static final class RectProvider implements RegionProvider {
        private final String world;

        private RectProvider(String world) { this.world = world; }

        @Override public ApplyResult replace(Deployment deployment) { return durable(); }
        @Override public List<String> containing(Position position) {
            return world.equals(position.world())
                && position.x() >= 0 && position.x() <= 8
                && position.z() >= 0 && position.z() <= 8
                ? List.of("region:animals")
                : List.of();
        }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "animal-rect-test"; }
        private static ApplyResult durable() {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
    }
}
