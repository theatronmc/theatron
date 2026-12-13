package com.apeyron.theatron.module.gesture;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * The pack's UV index (ADR-0112): for every visible bone, and for the slim arms, the pixel model
 * its item shows and the skin pixel behind each of that model's tints. The compiler writes it once
 * per pack; the runtime only samples a skin through it and never derives a layout of its own.
 */
final class SkinIndex {
    static final Set<String> SLIM_BONES = Set.of("left_upper_arm", "left_lower_arm", "right_upper_arm", "right_lower_arm");
    private static final int SKIN = 64;

    /** One bone variant: its item model and the (u, v) skin pixels of its base and overlay tints, flattened. */
    private record Bone(String itemModel, int[] base, int[] overlay) { }

    /**
     * One bone item dressed in a skin: its model, the color of every tint (base pixels first, then
     * overlay pixels) and each overlay pixel's alpha class, 0 empty, 1 translucent, 2 opaque.
     */
    record Dressed(String itemModel, int[] colors, float[] floats) { }

    private final Bone[] classic;
    private final Bone[] slim;

    private SkinIndex(Bone[] classic, Bone[] slim) { this.classic = classic; this.slim = slim; }

    static SkinIndex decode(JsonObject index, Set<String> packPaths) {
        if (!GestureAssets.ARTIFACT_COMPILER_VERSION.equals(index.get("compilerVersion").getAsString())) throw invalid();
        Bone[] classic = new Bone[CompiledGesture.BONES.size()];
        Bone[] slim = new Bone[CompiledGesture.BONES.size()];
        for (var element : index.getAsJsonArray("items")) {
            JsonObject item = element.getAsJsonObject();
            String bone = item.get("bone").getAsString();
            String variant = item.get("variant").getAsString();
            int position = CompiledGesture.BONES.indexOf(bone);
            Bone[] variants = "classic".equals(variant) ? classic
                : "slim".equals(variant) && SLIM_BONES.contains(bone) ? slim : null;
            String model = "theatron:gesture/pixel/" + variant + "/" + bone;
            if (position < 1 || variants == null || variants[position] != null
                || !model.equals(item.get("itemModel").getAsString())
                || !packPaths.contains("assets/theatron/items/gesture/pixel/" + variant + "/" + bone + ".json")) throw invalid();
            variants[position] = new Bone(model, pixels(item.getAsJsonArray("base")), pixels(item.getAsJsonArray("overlay")));
        }
        for (int bone = 1; bone < classic.length; bone++) {
            if (classic[bone] == null || SLIM_BONES.contains(CompiledGesture.BONES.get(bone)) != (slim[bone] != null)) throw invalid();
        }
        return new SkinIndex(classic, slim);
    }

    /** The ten visible bones in rig order, dressed from a 64×64 ARGB skin; a slim skin wears slim arms. */
    List<Dressed> dress(int[] argb, boolean slimModel) {
        if (argb.length != SKIN * SKIN) throw invalid();
        var dressed = new ArrayList<Dressed>(classic.length - 1);
        for (int position = 1; position < classic.length; position++) {
            Bone bone = slimModel && slim[position] != null ? slim[position] : classic[position];
            int bases = bone.base.length / 2;
            int overlays = bone.overlay.length / 2;
            int[] colors = new int[bases + overlays];
            float[] floats = new float[overlays];
            for (int i = 0; i < bases; i++) colors[i] = argb[bone.base[i * 2 + 1] * SKIN + bone.base[i * 2]] & 0xFFFFFF;
            for (int j = 0; j < overlays; j++) {
                int pixel = argb[bone.overlay[j * 2 + 1] * SKIN + bone.overlay[j * 2]];
                colors[bases + j] = pixel & 0xFFFFFF;
                floats[j] = Math.round((pixel >>> 24) / 255f * 2f);
            }
            dressed.add(new Dressed(bone.itemModel, colors, floats));
        }
        return List.copyOf(dressed);
    }

    private static int[] pixels(JsonArray pairs) {
        if (pairs.size() > SKIN * SKIN) throw invalid();
        int[] flattened = new int[pairs.size() * 2];
        for (int i = 0; i < pairs.size(); i++) {
            JsonArray pair = pairs.get(i).getAsJsonArray();
            if (pair.size() != 2) throw invalid();
            int u = pair.get(0).getAsInt();
            int v = pair.get(1).getAsInt();
            if (u < 0 || u >= SKIN || v < 0 || v >= SKIN) throw invalid();
            flattened[i * 2] = u;
            flattened[i * 2 + 1] = v;
        }
        return flattened;
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Invalid Gesture skin index"); }
}
