package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldMapCatalog;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorldCatalogPublisherTest {
    @Test void publishesLoadedWorldsWithoutMapAndResendsOnLinkReadyWithoutRepeatingUnchangedTicks() {
        List<JsonObject> sent = new ArrayList<>();
        var catalog = new WorldCatalogPublisher((type, payload) -> { assertEquals("world.catalog", type); sent.add(payload); });
        catalog.loaded("world", 24.5, -12.5); catalog.publish(); catalog.publish();
        assertEquals(1, sent.size());
        var world = sent.getFirst().getAsJsonArray("worlds").get(0).getAsJsonObject();
        assertEquals("world", world.get("worldKey").getAsString());
        assertEquals("LOADED", world.get("lifecycle").getAsString());
        assertEquals("UNAVAILABLE", world.get("mapAvailability").getAsString());
        assertEquals("EMPTY", world.get("tileCoverage").getAsString());
        assertEquals(24.5, world.get("spawnX").getAsDouble());
        assertEquals(-12.5, world.get("spawnZ").getAsDouble());
        catalog.resync(); assertEquals(2, sent.size());
        catalog.unloaded("world"); catalog.publish();
        assertEquals("UNLOADED", sent.getLast().getAsJsonArray("worlds").get(0).getAsJsonObject().get("lifecycle").getAsString());
        catalog.loaded("world", 1, 2); catalog.publish();
        assertEquals("LOADED", sent.getLast().getAsJsonArray("worlds").get(0).getAsJsonObject().get("lifecycle").getAsString());
        int count = sent.size(); catalog.close(); catalog.resync(); catalog.publish(); assertEquals(count, sent.size());
    }

    @Test void optionalMapMetadataCannotReplaceLifecycleAndRemovalKeepsWorldsVisible() {
        List<JsonObject> sent = new ArrayList<>();
        var catalog = new WorldCatalogPublisher((type, payload) -> sent.add(payload));
        catalog.loaded("world", 0, 0);
        var maps = new WorldMapCatalog.Snapshot(List.of(
            new WorldMapCatalog.View("world", true, true, "IDLE", Set.of("FULL_RENDER_START")),
            new WorldMapCatalog.View("archive", true, true, "IDLE", Set.of("FULL_RENDER_START"))
        ), "ACTIVE", Set.of("RENDERING_PAUSE"));
        catalog.maps(() -> maps); catalog.publish();
        var rows = sent.getLast().getAsJsonArray("worlds");
        assertEquals("archive", rows.get(0).getAsJsonObject().get("worldKey").getAsString());
        assertEquals("UNLOADED", rows.get(0).getAsJsonObject().get("lifecycle").getAsString());
        assertEquals("CACHED", rows.get(0).getAsJsonObject().get("mapAvailability").getAsString());
        assertTrue(rows.get(0).getAsJsonObject().getAsJsonArray("renderCapabilities").isEmpty());
        assertEquals("LIVE", rows.get(1).getAsJsonObject().get("mapAvailability").getAsString());
        catalog.maps(null); catalog.publish();
        rows = sent.getLast().getAsJsonArray("worlds");
        assertEquals(1, rows.size());
        assertEquals("world", rows.get(0).getAsJsonObject().get("worldKey").getAsString());
        assertEquals("LOADED", rows.get(0).getAsJsonObject().get("lifecycle").getAsString());
        assertEquals("UNAVAILABLE", rows.get(0).getAsJsonObject().get("mapAvailability").getAsString());
    }
}
