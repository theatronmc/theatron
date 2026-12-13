package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Logger;
import org.bukkit.Bukkit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class RegionReadRuntimeTest {
    private RegionRuntime regions;
    private RegionProvider provider;
    private RegionReadRuntime reads;
    private BlockPosition position;
    private final AtomicBoolean onThread = new AtomicBoolean(true);
    private final RuntimeResourceReference reference = new RuntimeResourceReference(RegionReadContract.REGION_KIND, "direct:placement/square");

    @BeforeEach void start() {
        var server = MockBukkit.mock();
        var world = server.addSimpleWorld("region-read-world");
        position = new BlockPosition(world.getUID(), -3, 71, 4);
        provider = mock(RegionProvider.class);
        when(provider.containing(any())).thenReturn(List.of());
        var logger = Logger.getLogger("region-reads-test");
        regions = new RegionRuntime(logger, new RegionPopulator(logger, () -> null), provider);
        regions.replaceAll(List.of(new RuntimeRegion("direct:placement/" + "square", "square", world.getName(),
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(16, 0), new RuntimeRegion.Vertex(16, 16), new RuntimeRegion.Vertex(0, 16)),
            null, null, null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral())));
        reads = new RegionReadRuntime(regions::regionKeyForResource, regions::containing, id -> {
            var loaded = Bukkit.getWorld(id); return loaded == null ? null : loaded.getName();
        }, onThread::get);
    }
    @AfterEach void stop() { reads.close(); regions.close(); MockBukkit.unmock(); }

    @Test void delegatesExactWorldAndCoordinatesToProviderAuthorityWithoutCopyingGeometry() {
        assertFalse(reads.contains(reference, position));
        when(provider.containing(any())).thenReturn(List.of("square", "external"));
        assertTrue(reads.contains(reference, position));
        verify(provider, times(2)).containing(new RegionProvider.Position("region-read-world", -3, 71, 4));
        // The point is outside the authored polygon: this boundary intentionally follows the provider.
        when(provider.containing(any())).thenReturn(List.of("external"));
        assertFalse(reads.contains(reference, position));
    }
    @Test void removedOrUnpublishedRegionsAreUnavailableEvenIfProviderStillReportsThem() {
        when(provider.containing(any())).thenReturn(List.of("square", "external"));
        assertThrows(IllegalArgumentException.class, () -> reads.contains(new RuntimeResourceReference(RegionReadContract.REGION_KIND, "external"), position));
        regions.replaceAll(List.of());
        assertThrows(IllegalArgumentException.class, () -> reads.contains(reference, position));
        verify(provider, never()).containing(any());
    }
    @Test void invalidKindsAndUnloadedWorldsDoNotBecomeOutsideResults() {
        assertThrows(IllegalArgumentException.class, () -> reads.contains(new RuntimeResourceReference("theatron:variable", "square"), position));
        assertThrows(IllegalStateException.class, () -> reads.contains(reference, new BlockPosition(UUID.randomUUID(), 0, 70, 0)));
        verify(provider, never()).containing(any());
    }
    @Test void wrongThreadAndClosedHandlesCannotReadProjectionOrProvider() {
        onThread.set(false);
        assertThrows(IllegalStateException.class, () -> reads.contains(reference, position));
        onThread.set(true); reads.close(); reads.close();
        assertThrows(IllegalStateException.class, () -> reads.contains(reference, position));
        verify(provider, never()).containing(any());
    }
    @Test void fullPublicationIdentityIsStagedRetiredAndRestoredWithTheSameAuthoredRegion() throws Exception {
        var context = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local();
        var materializer = new RegionMaterializer(regions, provider, mock(com.apeyron.theatron.api.MainThread.class));
        var previous = authored(reference.key());
        String nextKey = "scenario:" + "a".repeat(64) + ":2/direct:placement/square";
        var next = authored(nextKey);
        var nextReference = new RuntimeResourceReference(RegionReadContract.REGION_KIND, nextKey);
        when(provider.containing(any())).thenReturn(List.of("square"));
        when(provider.replace(any())).thenReturn(new RegionProvider.ApplyResult(0, 1, 0, RegionProvider.Durability.DURABLE, List.of()));
        assertEquals(java.util.Set.of(RegionReadContract.REGION_KIND), materializer.referenceKinds());
        var frozen = materializer.resolveReferences(context, List.of(next), java.util.Set.of(nextReference, reference));
        assertEquals(java.util.Set.of(nextReference), frozen.keySet());
        verify(provider, never()).replace(any());
        var prepared = materializer.prepare(context, List.of(next));
        prepared.apply();
        assertTrue(reads.contains(reference, position));
        assertThrows(IllegalArgumentException.class, () -> reads.contains(nextReference, position));
        prepared.publish();
        assertTrue(reads.contains(nextReference, position));
        assertThrows(IllegalArgumentException.class, () -> reads.contains(reference, position));
        assertThrows(IllegalArgumentException.class, () -> reads.contains(
            new RuntimeResourceReference(RegionReadContract.REGION_KIND, "square"), position));
        assertEquals(nextKey, regions.snapshot().get(0).resourceKey());
        assertEquals("square", regions.snapshot().get(0).key());
        prepared.compensate(context, List.of(previous));
        assertTrue(reads.contains(reference, position));
        assertThrows(IllegalArgumentException.class, () -> reads.contains(nextReference, position));
        verify(provider).compensate();
        regions.close();
        assertThrows(IllegalArgumentException.class, () -> reads.contains(reference, position));
    }

    @Test void conflictingPublicationOrAuthoredIdentitiesCannotReplaceTheActiveProjection() throws Exception {
        var context = com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local();
        var materializer = new RegionMaterializer(regions, provider, mock(com.apeyron.theatron.api.MainThread.class));
        var first = authored(reference.key());
        var sameAuthored = authored("scenario:second/direct:placement/square");
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> materializer.prepare(context, List.of(first, sameAuthored)));
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> materializer.resolveReferences(context, List.of(first, first), java.util.Set.of(reference)));
        when(provider.containing(any())).thenReturn(List.of("square"));
        assertTrue(reads.contains(reference, position));
        verify(provider, never()).replace(any());
    }

    @Test void failedFeatureReplacementClosesReferenceLookupUntilCompensationRebuildsIt() {
        var populator = mock(RegionPopulator.class);
        doThrow(new IllegalStateException("population failed")).when(populator).populate(anyString(), any(), anyList(), any());
        var runtime = new RegionRuntime(Logger.getLogger("failed-region-projection"), populator, provider);
        var current = regions.snapshot().get(0);
        var next = new RuntimeRegion("scenario:new/direct:placement/square", current.key(), current.world(),
            current.vertices(), null, null, null, 0,
            List.of(new RuntimeRegion.RuntimeRegionModule("population-one", "population", new com.google.gson.JsonObject())), com.apeyron.theatron.api.region.RegionPolicy.neutral());
        runtime.replaceAll(List.of(current));
        var scoped = new RegionReadRuntime(runtime::regionKeyForResource, runtime::containing,
            id -> "region-read-world", () -> true);
        when(provider.containing(any())).thenReturn(List.of("square"));
        try {
            assertTrue(scoped.contains(reference, position));
            assertThrows(IllegalStateException.class, () -> runtime.replaceAll(List.of(next)));
            assertThrows(IllegalArgumentException.class, () -> scoped.contains(reference, position));
            assertThrows(IllegalArgumentException.class, () -> scoped.contains(
                new RuntimeResourceReference(RegionReadContract.REGION_KIND, next.resourceKey()), position));
            runtime.replaceAll(List.of(current));
            assertTrue(scoped.contains(reference, position));
        } finally { scoped.close(); runtime.close(); }
    }

    private com.apeyron.theatron.api.runtime.RuntimeResourceView authored(String resourceKey) {
        var body = new com.google.gson.JsonObject();
        body.addProperty("key", "square");
        body.addProperty("regionKey", "obsolete:alias");
        body.addProperty("world", "region-read-world");
        var shape = new com.google.gson.JsonObject();
        var vertices = new com.google.gson.JsonArray();
        for (int[] point : List.of(new int[]{0, 0}, new int[]{16, 0}, new int[]{16, 16}, new int[]{0, 16})) {
            var vertex = new com.google.gson.JsonObject(); vertex.addProperty("x", point[0]); vertex.addProperty("z", point[1]); vertices.add(vertex);
        }
        shape.add("vertices", vertices); body.add("shape", shape);
        body.add("flags", new com.google.gson.JsonObject()); body.add("modules", new com.google.gson.JsonArray());
        return new com.apeyron.theatron.api.runtime.RuntimeResourceView(resourceKey, "region", 2, body, List.of(), List.of());
    }

    @Test void providerFailureRemainsUnavailableInsteadOfFalse() {
        when(provider.containing(any())).thenThrow(new IllegalStateException("Provider unavailable"));
        var failure = assertThrows(IllegalStateException.class, () -> reads.contains(reference, position));
        assertEquals("Provider unavailable", failure.getMessage());
    }
}
