package com.apeyron.theatron.module.citizens;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import com.apeyron.theatron.api.npc.NpcProvider.Definition;
import com.apeyron.theatron.api.npc.NpcProvider.Placement;
import com.apeyron.theatron.api.npc.NpcProvider.Position;
import com.apeyron.theatron.api.npc.NpcProvider.PropertyValue;
import com.google.gson.JsonObject;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

final class CitizensNpcPropertyPrecedenceTest {
    private static final String SCALE = "theatron:npc.appearance.scale";

    @Test
    void placementScaleReplacesTheDefinitionValueRatherThanMultiplyingIt() {
        Definition definition = new Definition(
            2, "npc:ada", "Ada", "minecraft:player", "persistent", null, true, 30,
            Map.of(SCALE, scale(2)), List.of(), Map.of()
        );
        Placement placement = new Placement(
            "npc:ada", "npc:ada", "world", new Position(0, null, 0, 0, 0),
            Map.of(SCALE, scale(0.5))
        );

        double effective = CitizensV2Provider.mergedProperties(definition, placement)
            .get(SCALE).value().getAsJsonObject().get("scale").getAsDouble();

        assertEquals(0.5, effective);
        assertNotEquals(1, effective);
    }

    private static PropertyValue scale(double value) {
        JsonObject object = new JsonObject();
        object.addProperty("scale", value);
        return new PropertyValue("object", object);
    }
}
