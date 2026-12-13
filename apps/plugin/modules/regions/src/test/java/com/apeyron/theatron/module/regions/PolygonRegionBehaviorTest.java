package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RuntimeRegion;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PolygonRegionBehaviorTest {
    private static final List<RuntimeRegion.Vertex> CONCAVE = List.of(
        new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(47, 0),
        new RuntimeRegion.Vertex(47, 15), new RuntimeRegion.Vertex(15, 15),
        new RuntimeRegion.Vertex(15, 47), new RuntimeRegion.Vertex(0, 47));

    @Test
    void populationSamplingNeverUsesTheConcaveNotch() {
        Random random = new Random(42);
        for (int sample = 0; sample < 500; sample++) {
            RegionPopulator.Point point = RegionPopulator.samplePoint(random, CONCAVE, 0, 0, 47, 47);
            assertTrue(RegionPopulator.inside(CONCAVE, point.x(), point.z()));
            assertFalse(point.x() > 15 && point.z() > 15);
        }
    }

    @Test
    void forcedChunksExcludeChunksWhollyInsideTheConcaveNotch() {
        var chunks = RegionRuntime.intersectingChunks(CONCAVE);
        long excluded = ((long) 2 << 32) ^ 2L;
        assertFalse(chunks.contains(excluded));
        assertTrue(chunks.size() < 9);
    }
}
