package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class RegionPopulationSkinTest {
    @Test
    void compiledPresetReplacesMojangAccountWithSignedRuntimeMaterial() {
        JsonObject compiled = new JsonObject();
        compiled.addProperty("cacheKey", "catalog-hash");
        compiled.addProperty("model", "slim");
        compiled.addProperty("textureValue", "texture");
        compiled.addProperty("textureSignature", "signature");

        Map<String, NpcProvider.PropertyValue> properties = RegionPopulator.properties(
            "Notch", compiled, false, 0, 0, 5, 5, 0, 1,
            NpcSpec.Goal.NONE, NpcSpec.Equipment.NONE, NpcSpec.Inventory.NONE, NpcSpec.Appearance.NONE);

        assertFalse(properties.containsKey("theatron:npc.skin.account"));
        JsonObject signed = properties.get("theatron:npc.skin.signed-texture").value().getAsJsonObject();
        assertEquals("catalog-hash", signed.get("cacheKey").getAsString());
        assertEquals("slim", signed.get("model").getAsString());
        assertEquals("texture", signed.get("value").getAsString());
        assertEquals("signature", signed.get("signature").getAsString());
    }

    @Test
    void mojangAccountIsKeptWhenNoCompiledPresetExists() {
        Map<String, NpcProvider.PropertyValue> properties = RegionPopulator.properties(
            "Notch", null, false, 0, 0, 5, 5, 0, 1,
            NpcSpec.Goal.NONE, NpcSpec.Equipment.NONE, NpcSpec.Inventory.NONE, NpcSpec.Appearance.NONE);

        assertEquals("Notch", properties.get("theatron:npc.skin.account").value().getAsString());
        assertFalse(properties.containsKey("theatron:npc.skin.signed-texture"));
    }
}
