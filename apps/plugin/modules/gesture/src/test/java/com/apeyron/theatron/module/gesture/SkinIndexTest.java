package com.apeyron.theatron.module.gesture;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class SkinIndexTest {
    @Test void dressesEveryVisibleBoneInRigOrderFromTheSkinPixelsTheIndexNames() {
        int[] skin = new int[64 * 64];
        for (int bone = 1; bone < CompiledGesture.BONES.size(); bone++) {
            skin[bone] = 0xFF000000 | bone;                       // base (bone, 0)
            skin[64 + bone] = (bone % 3 == 0 ? 0x00 : bone % 3 == 1 ? 0x80 : 0xFF) << 24 | 0x100 * bone; // overlay (bone, 1)
            skin[2 * 64 + bone] = 0xFF000000 | 0x10000 * bone;    // slim base (bone, 2)
        }
        var classic = synthetic().dress(skin, false);
        assertEquals(CompiledGesture.BONES.size() - 1, classic.size());
        for (int bone = 1; bone < CompiledGesture.BONES.size(); bone++) {
            var dressed = classic.get(bone - 1);
            assertEquals("theatron:gesture/pixel/classic/" + CompiledGesture.BONES.get(bone), dressed.itemModel());
            assertArrayEquals(new int[] { bone, 0x100 * bone }, dressed.colors(), "base pixels first, then overlay pixels");
            assertArrayEquals(new float[] { bone % 3 }, dressed.floats(), "alpha 0, 128 and 255 are empty, translucent and opaque");
        }
        var slim = synthetic().dress(skin, true);
        for (int bone = 1; bone < CompiledGesture.BONES.size(); bone++) {
            String name = CompiledGesture.BONES.get(bone);
            boolean arm = SkinIndex.SLIM_BONES.contains(name);
            assertEquals("theatron:gesture/pixel/" + (arm ? "slim" : "classic") + "/" + name, slim.get(bone - 1).itemModel());
            assertEquals(arm ? 0x10000 * bone : bone, slim.get(bone - 1).colors()[0], "a slim skin wears slim arms and classic everything else");
        }
    }

    @Test void refusesAnIndexThatMissesABoneStraysFromTheSkinOrNamesAnItemTheBackDoesNotCarry() {
        var missing = index();
        missing.getAsJsonArray("items").remove(0);
        assertThrows(IllegalArgumentException.class, () -> SkinIndex.decode(missing, paths(index())));
        var slimHead = index();
        slimHead.getAsJsonArray("items").add(item("head", "slim", 0));
        assertThrows(IllegalArgumentException.class, () -> SkinIndex.decode(slimHead, paths(slimHead)));
        var outside = index();
        outside.getAsJsonArray("items").get(0).getAsJsonObject().add("base", pairs(64, 0));
        assertThrows(IllegalArgumentException.class, () -> SkinIndex.decode(outside, paths(outside)));
        var unpacked = paths(index());
        unpacked.remove(unpacked.iterator().next());
        assertThrows(IllegalArgumentException.class, () -> SkinIndex.decode(index(), unpacked));
        assertThrows(IllegalArgumentException.class, () -> synthetic().dress(new int[64 * 32], false));
    }

    /** A valid index with one base and one overlay pixel per bone variant; enough to dress a rig. */
    static SkinIndex synthetic() { return SkinIndex.decode(index(), paths(index())); }

    static JsonObject index() {
        JsonObject index = new JsonObject();
        index.addProperty("compilerVersion", GestureAssets.ARTIFACT_COMPILER_VERSION);
        JsonArray items = new JsonArray();
        for (int bone = 1; bone < CompiledGesture.BONES.size(); bone++) {
            String name = CompiledGesture.BONES.get(bone);
            items.add(item(name, "classic", 0));
            if (SkinIndex.SLIM_BONES.contains(name)) items.add(item(name, "slim", 2));
        }
        index.add("items", items);
        return index;
    }

    static Set<String> paths(JsonObject index) {
        Set<String> paths = new HashSet<>();
        for (var item : index.getAsJsonArray("items")) paths.add("assets/theatron/items/gesture/pixel/"
            + item.getAsJsonObject().get("variant").getAsString() + "/" + item.getAsJsonObject().get("bone").getAsString() + ".json");
        return paths;
    }

    private static JsonObject item(String bone, String variant, int row) {
        JsonObject item = new JsonObject();
        int u = CompiledGesture.BONES.indexOf(bone);
        item.addProperty("bone", bone);
        item.addProperty("variant", variant);
        item.addProperty("itemModel", "theatron:gesture/pixel/" + variant + "/" + bone);
        item.add("base", pairs(u, row));
        item.add("overlay", pairs(u, row + 1));
        return item;
    }

    private static JsonArray pairs(int u, int v) {
        JsonArray pair = new JsonArray();
        pair.add(u);
        pair.add(v);
        JsonArray pairs = new JsonArray();
        pairs.add(pair);
        return pairs;
    }

    static List<String> visibleBones() { return CompiledGesture.BONES.subList(1, CompiledGesture.BONES.size()); }
}
