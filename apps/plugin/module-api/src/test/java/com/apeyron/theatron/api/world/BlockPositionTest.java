package com.apeyron.theatron.api.world;

import com.google.gson.JsonParser;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BlockPositionTest {
    @Test void roundTripsExactBoundariesAndDoesNotRetainMutableJson() {
        var expected = new BlockPosition(UUID.randomUUID(), Integer.MIN_VALUE, 0, Integer.MAX_VALUE);
        var json = expected.toJson();
        var decoded = BlockPosition.fromJson(json);
        json.addProperty("x", 7);
        assertEquals(expected, decoded);
        assertEquals(Integer.MIN_VALUE, decoded.toJson().get("x").getAsInt());
    }
    @Test void refusesLossyNumbersWrongKindsAndIncompleteShapes() {
        var source = new BlockPosition(UUID.randomUUID(), 1, 2, 3).toJson();
        for (var raw : new String[]{"2147483648", "-2147483649", "1.5", "1e100", "null", "true", "\"1\"", "[]", "{}"}) {
            var copy = source.deepCopy(); copy.add("x", JsonParser.parseString(raw));
            assertThrows(IllegalArgumentException.class, () -> BlockPosition.fromJson(copy), raw);
        }
        var missing = source.deepCopy(); missing.remove("z");
        assertThrows(IllegalArgumentException.class, () -> BlockPosition.fromJson(missing));
        var extra = source.deepCopy(); extra.addProperty("world", "world");
        assertThrows(IllegalArgumentException.class, () -> BlockPosition.fromJson(extra));
    }
    @Test void refusesNoncanonicalOrMalformedWorldIdentity() {
        for (var world : new String[]{"world", "1-1-1-1-1", "", "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"}) {
            var copy = new BlockPosition(UUID.randomUUID(), 0, 0, 0).toJson(); copy.addProperty("worldId", world);
            assertThrows(IllegalArgumentException.class, () -> BlockPosition.fromJson(copy));
        }
    }
}
