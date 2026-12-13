package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureIds;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** One compiled clip of the active clip set; every clip of a set shares the same decoded rig. */
final class CompiledGesture {
    static final int MAX_CLIPS = 16;
    static final int STRIDE = 10;
    static final List<String> BONES = List.of("root", "torso", "head", "left_upper_arm", "left_lower_arm",
        "right_upper_arm", "right_lower_arm", "left_upper_leg", "left_lower_leg", "right_upper_leg", "right_lower_leg");
    enum Mode { ONCE, LOOP, HOLD_LAST }

    private final String id;
    private final int[] parents;
    private final double[] bind;
    private final int duration;
    private final int loopStart;
    private final int loopEnd;
    private final int blendIn;
    private final int blendOut;
    private final int mask;
    private final double[] bones, channels, starts, ends, offsets, from, to;
    private final GestureMarkers effects;

    private CompiledGesture(String id, int[] parents, double[] bind, JsonObject clip) {
        this.id = id;
        this.parents = parents;
        this.bind = bind;
        duration = integer(clip, "durationMs", 1, 60_000);
        loopStart = integer(clip, "loopStartMs", 0, duration);
        loopEnd = integer(clip, "loopEndMs", loopStart + 1, duration);
        blendIn = integer(clip, "blendInMs", 0, 10_000);
        blendOut = integer(clip, "blendOutMs", 0, 10_000);
        effects = new GestureMarkers(clip, duration, loopStart, loopEnd);
        double[] masks = array(clip, "maskWords", 1, 0, (1 << BONES.size()) - 1);
        if (masks.length != 1 || masks[0] != Math.rint(masks[0])) throw invalid();
        mask = (int) masks[0];
        bones = array(clip, "segmentBoneIndices", 16_384, 0, BONES.size() - 1);
        channels = array(clip, "segmentChannelCodes", 16_384, 0, 2);
        starts = array(clip, "segmentStartMs", 16_384, 0, duration);
        ends = array(clip, "segmentEndMs", 16_384, 0, duration);
        offsets = array(clip, "segmentValueOffsets", 16_385, 0, 65_536);
        from = array(clip, "segmentFromValues", 65_536, -64, 64);
        to = array(clip, "segmentToValues", 65_536, -64, 64);
        if (channels.length != bones.length || starts.length != bones.length || ends.length != bones.length
            || offsets.length != bones.length + 1 || offsets[0] != 0 || from.length != to.length
            || offsets[offsets.length - 1] != from.length) throw invalid();
        for (int i = 0; i < bones.length; i++) {
            if (bones[i] != Math.rint(bones[i]) || channels[i] != Math.rint(channels[i])
                || offsets[i] != Math.rint(offsets[i]) || ends[i] < starts[i]
                || offsets[i + 1] - offsets[i] != (channels[i] == 1 ? 4 : 3)) throw invalid();
            int offset = (int) offsets[i];
            if (channels[i] == 1) {
                requireQuaternion(from, offset);
                requireQuaternion(to, offset);
                double dot = 0;
                for (int c = 0; c < 4; c++) dot += from[offset + c] * to[offset + c];
                if (dot < 0) throw invalid();
            } else if (channels[i] == 2) {
                for (int c = 0; c < 3; c++) if (from[offset + c] < 0.1 || to[offset + c] < 0.1
                    || from[offset + c] > 2 || to[offset + c] > 2) throw invalid();
            }
        }
    }

    /**
     * Decodes one rig and the clip set compiled against it, keyed by clip id. The set must hold
     * Talk, at most {@value #MAX_CLIPS} clips and no duplicate or malformed id.
     */
    static Map<String, CompiledGesture> decode(JsonObject rig, JsonObject clips) {
        requireHeader(rig);
        requireHeader(clips);
        if (!"theatron-humanoid-v1".equals(rig.get("profile").getAsString())) throw invalid();
        JsonArray rows = rig.getAsJsonArray("bones");
        if (rows.size() != BONES.size()) throw invalid();
        int[] parents = new int[BONES.size()];
        double[] bind = new double[BONES.size() * STRIDE];
        for (int i = 0; i < parents.length; i++) {
            JsonObject row = rows.get(i).getAsJsonObject();
            if (!BONES.get(i).equals(row.get("id").getAsString()) || integer(row, "index", 0, 10) != i) throw invalid();
            parents[i] = integer(row, "parentIndex", -1, i - 1);
            if (i > 0 && parents[i] < 0) throw invalid();
            integer(row, "subtreeEndIndex", i + 1, BONES.size());
            JsonObject local = row.getAsJsonObject("bind");
            copyExact(array(local, "translation", 3, -4, 4), bind, i * STRIDE, 3);
            copyExact(array(local, "rotation", 4, -1, 1), bind, i * STRIDE + 3, 4);
            requireQuaternion(bind, i * STRIDE + 3);
            copyExact(array(local, "scale", 3, 0.1, 2), bind, i * STRIDE + 7, 3);
        }
        JsonArray entries = clips.getAsJsonArray("clips");
        if (entries == null || entries.isEmpty() || entries.size() > MAX_CLIPS) throw invalid();
        Map<String, CompiledGesture> set = new TreeMap<>();
        for (var entry : entries) {
            JsonObject clip = entry.getAsJsonObject();
            String id = clip.get("id").getAsString();
            if (!GestureIds.isValid(id) || set.containsKey(id)) throw invalid();
            set.put(id, new CompiledGesture(id, parents, bind, clip));
        }
        if (!set.containsKey(GestureIds.TALK)) throw invalid();
        return Collections.unmodifiableMap(set);
    }

    String id() { return id; }
    int blendInMs() { return blendIn; }
    GestureMarkers markers() { return effects; }
    int blendOutMs() { return blendOut; }
    int durationMs() { return duration; }
    int loopStartMs() { return loopStart; }
    int loopEndMs() { return loopEnd; }
    Evaluator evaluator() { return new Evaluator(); }

    final class Evaluator {
        private final double[] local = new double[bind.length];
        private final double[] world = new double[bind.length];
        private final double[] previous = new double[bind.length];
        private final boolean[] dirty = new boolean[parents.length];
        private boolean initialized;
        private int dirtyBones;

        int dirtyBones() { return dirtyBones; }

        double[] sample(long elapsedMs, Mode mode, double weight, double lookYaw, double lookPitch) {
            if (elapsedMs < 0 || !Double.isFinite(weight) || weight < 0 || weight > 1
                || !Double.isFinite(lookYaw) || !Double.isFinite(lookPitch)) throw invalid();
            long time = mode == Mode.LOOP && elapsedMs >= loopEnd
                ? loopStart + (elapsedMs - loopStart) % (loopEnd - loopStart) : Math.min(duration, elapsedMs);
            System.arraycopy(bind, 0, local, 0, bind.length);
            for (int segment = 0; segment < bones.length; segment++) {
                int bone = (int) bones[segment];
                if ((mask & (1 << bone)) == 0 || time < starts[segment] || time > ends[segment]) continue;
                int channel = (int) channels[segment];
                int offset = (int) offsets[segment];
                int width = channel == 1 ? 4 : 3;
                int destination = bone * STRIDE + (channel == 0 ? 0 : channel == 1 ? 3 : 7);
                double ratio = ends[segment] == starts[segment] ? 0 : (time - starts[segment]) / (ends[segment] - starts[segment]);
                for (int c = 0; c < width; c++) {
                    double value = from[offset + c] + (to[offset + c] - from[offset + c]) * ratio;
                    local[destination + c] = channel == 0 ? bind[destination + c] + value * weight
                        : channel == 2 ? bind[destination + c] * (1 + (value - 1) * weight)
                        : (c == 3 ? 1 - weight : 0) + value * weight;
                }
                if (channel == 1) normalize(local, destination);
            }
            double yaw = Math.toRadians(Math.clamp(lookYaw, -75, 75)) / 2;
            double pitch = Math.toRadians(Math.clamp(lookPitch, -60, 60)) / 2;
            multiply(local, 2 * STRIDE + 3, Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw),
                -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw));
            dirtyBones = 0;
            for (int bone = 0; bone < parents.length; bone++) {
                boolean changed = !initialized || parents[bone] >= 0 && dirty[parents[bone]];
                int offset = bone * STRIDE;
                for (int c = 0; c < STRIDE && !changed; c++) changed = local[offset + c] != previous[offset + c];
                dirty[bone] = changed;
                if (changed) { compose(bone); dirtyBones++; }
            }
            System.arraycopy(local, 0, previous, 0, local.length);
            initialized = true;
            return world;
        }

        private void compose(int bone) {
            int i = bone * STRIDE;
            int parent = parents[bone];
            if (parent < 0) { System.arraycopy(local, i, world, i, STRIDE); return; }
            int p = parent * STRIDE;
            double x = local[i] * world[p + 7], y = local[i + 1] * world[p + 8], z = local[i + 2] * world[p + 9];
            double qx = world[p + 3], qy = world[p + 4], qz = world[p + 5], qw = world[p + 6];
            double tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
            world[i] = world[p] + x + qw * tx + qy * tz - qz * ty;
            world[i + 1] = world[p + 1] + y + qw * ty + qz * tx - qx * tz;
            world[i + 2] = world[p + 2] + z + qw * tz + qx * ty - qy * tx;
            System.arraycopy(world, p + 3, world, i + 3, 4);
            multiply(world, i + 3, local[i + 3], local[i + 4], local[i + 5], local[i + 6]);
            for (int c = 7; c < STRIDE; c++) world[i + c] = world[p + c] * local[i + c];
        }
    }

    private static void multiply(double[] values, int i, double x, double y, double z, double w) {
        double ax = values[i], ay = values[i + 1], az = values[i + 2], aw = values[i + 3];
        values[i] = aw * x + ax * w + ay * z - az * y;
        values[i + 1] = aw * y - ax * z + ay * w + az * x;
        values[i + 2] = aw * z + ax * y - ay * x + az * w;
        values[i + 3] = aw * w - ax * x - ay * y - az * z;
    }

    private static void normalize(double[] values, int offset) {
        double norm = 0;
        for (int i = 0; i < 4; i++) norm += values[offset + i] * values[offset + i];
        if (norm < 1e-12) throw invalid();
        double scale = 1 / Math.sqrt(norm);
        for (int i = 0; i < 4; i++) values[offset + i] *= scale;
    }

    private static void requireQuaternion(double[] values, int offset) {
        double norm = 0;
        for (int i = 0; i < 4; i++) norm += values[offset + i] * values[offset + i];
        if (Math.abs(norm - 1) > 1e-5) throw invalid();
    }

    private static void requireHeader(JsonObject value) {
        if (integer(value, "schemaVersion", 1, 1) != 1
            || !"gesture-compiler-v1".equals(value.get("compilerVersion").getAsString())
            || !value.get("sourceSha256").getAsString().matches("[a-f0-9]{64}")) throw invalid();
    }

    private static int integer(JsonObject value, String field, int min, int max) {
        double number = value.get(field).getAsDouble();
        if (!Double.isFinite(number) || number != Math.rint(number) || number < min || number > max) throw invalid();
        return (int) number;
    }

    private static double[] array(JsonObject value, String field, int maxLength, double min, double max) {
        JsonArray source = value.getAsJsonArray(field);
        if (source == null || source.size() > maxLength) throw invalid();
        double[] result = new double[source.size()];
        for (int i = 0; i < result.length; i++) {
            result[i] = source.get(i).getAsDouble();
            if (!Double.isFinite(result[i]) || result[i] < min || result[i] > max) throw invalid();
        }
        return result;
    }

    private static void copyExact(double[] source, double[] target, int offset, int length) {
        if (source.length != length) throw invalid();
        System.arraycopy(source, 0, target, offset, length);
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Invalid compiled Gesture artifact"); }
}
