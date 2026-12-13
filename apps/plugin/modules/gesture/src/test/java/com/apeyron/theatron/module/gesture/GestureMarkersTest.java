package com.apeyron.theatron.module.gesture;

import com.google.gson.JsonParser;
import java.util.ArrayList;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class GestureMarkersTest {
    @Test void coalescesMissedLoopsAndNeverRepeatsAClockCrossing() {
        var markers = markers();
        var calls = new ArrayList<String>();
        markers.crossed(-1, 100, CompiledGesture.Mode.LOOP, (marker, cycle) -> calls.add(marker.index() + ":" + cycle));
        markers.crossed(100, 100, CompiledGesture.Mode.LOOP, (marker, cycle) -> fail("Duplicate crossing"));
        markers.crossed(100, 10_100, CompiledGesture.Mode.LOOP, (marker, cycle) -> calls.add(marker.index() + ":" + cycle));
        assertEquals(java.util.List.of("0:0", "0:10"), calls);
        calls.clear();
        markers.crossed(100, 10_100, CompiledGesture.Mode.ONCE, (marker, cycle) -> fail("Once marker replayed"));
    }
    @Test void refusesOutOfRangeOrExecutableMarkerResources() {
        var json = json(); json.getAsJsonArray("markerParameters").set(0, new com.google.gson.JsonPrimitive(5));
        assertThrows(IllegalArgumentException.class, () -> new GestureMarkers(json, 2000, 0, 1000));
        json.getAsJsonArray("markerResources").set(0, new com.google.gson.JsonPrimitive("/op alice"));
        assertThrows(IllegalArgumentException.class, () -> new GestureMarkers(json, 2000, 0, 1000));
    }
    private static GestureMarkers markers() { return new GestureMarkers(json(), 2000, 0, 1000); }
    private static com.google.gson.JsonObject json() { return JsonParser.parseString("""
        {"markerTimesMs":[100],"markerTypeCodes":[0],"markerResources":["minecraft:entity.villager.ambient"],
         "markerParameterOffsets":[0,2],"markerParameters":[1,1]}
        """).getAsJsonObject(); }
}
