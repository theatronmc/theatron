package com.apeyron.theatron.module.gesture;

import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BiConsumer;

final class GestureMarkers {
    enum Kind { SOUND, PARTICLE }
    record Marker(int index, int timeMs, Kind kind, String resource, double first, double second, double third) { }
    private final List<Marker> markers;
    private final int loopStart, loopEnd;

    GestureMarkers(JsonObject clip, int duration, int loopStart, int loopEnd) {
        this.loopStart = loopStart; this.loopEnd = loopEnd;
        var times = clip.getAsJsonArray("markerTimesMs");
        var types = clip.getAsJsonArray("markerTypeCodes");
        var resources = clip.getAsJsonArray("markerResources");
        var offsets = clip.getAsJsonArray("markerParameterOffsets");
        var values = clip.getAsJsonArray("markerParameters");
        if (times.size() > 64 || types.size() != times.size() || resources.size() != times.size()
            || offsets.size() != times.size() + 1 || offsets.get(0).getAsInt() != 0 || values.size() > 192
            || offsets.get(offsets.size() - 1).getAsInt() != values.size()) throw invalid();
        var result = new ArrayList<Marker>();
        for (int i = 0; i < times.size(); i++) {
            double time = times.get(i).getAsDouble(), type = types.get(i).getAsDouble();
            double offset = offsets.get(i).getAsDouble(), end = offsets.get(i + 1).getAsDouble();
            String resource = resources.get(i).getAsString();
            if (time != Math.rint(time) || !range(time, 0, duration) || i > 0 && time < result.getLast().timeMs()
                || type != 0 && type != 1 || offset != Math.rint(offset) || end - offset != (type == 0 ? 2 : 3)
                || offset < 0 || end > values.size() || !resource.matches("[a-z0-9_.-]+:[a-z0-9_./-]{1,128}")) throw invalid();
            double first = values.get((int) offset).getAsDouble(), second = values.get((int) offset + 1).getAsDouble();
            double third = type == 0 ? 0 : values.get((int) offset + 2).getAsDouble();
            if (type == 0 ? !range(first, 0, 4) || !range(second, .5, 2)
                : first != Math.rint(first) || !range(first, 0, 1000) || !range(second, 0, 16) || !range(third, 0, 4)) throw invalid();
            result.add(new Marker(i, (int) time, type == 0 ? Kind.SOUND : Kind.PARTICLE, resource, first, second, third));
        }
        markers = List.copyOf(result);
    }

    void crossed(long previous, long now, CompiledGesture.Mode mode, BiConsumer<Marker, Long> effect) {
        if (now <= previous) return;
        for (var marker : markers) {
            long cycle = 0;
            if (mode == CompiledGesture.Mode.LOOP && marker.timeMs() >= loopStart && marker.timeMs() < loopEnd
                && now >= marker.timeMs()) cycle = (now - marker.timeMs()) / (loopEnd - loopStart);
            long crossing = marker.timeMs() + cycle * (loopEnd - loopStart);
            if (crossing > previous && crossing <= now) effect.accept(marker, cycle);
        }
    }
    private static boolean range(double value, double min, double max) { return Double.isFinite(value) && value >= min && value <= max; }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Invalid compiled Gesture marker"); }
}
