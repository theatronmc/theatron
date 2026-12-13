package com.apeyron.theatron.api.value;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class Binary64ValueTest {
    @Test void finiteRoundTripsPreserveEveryBitIncludingSignedZero() {
        double[] values = {0.0, -0.0, 7.0, 7.1234567891, -7.1234567891,
            Double.MIN_VALUE, -Double.MIN_VALUE, Double.MIN_NORMAL, -Double.MIN_NORMAL,
            Double.MAX_VALUE, -Double.MAX_VALUE, Math.nextUp(1.0), Math.nextDown(1.0)};
        for (double value : values) {
            var encoded = new Binary64Value(value).toJson();
            assertEquals(Double.doubleToRawLongBits(value),
                Double.doubleToRawLongBits(Binary64Value.fromJson(encoded).value()));
        }
        assertEquals("0.0", new Binary64Value(0.0).toJson().get("value").getAsString());
        assertEquals("-0.0", new Binary64Value(-0.0).toJson().get("value").getAsString());
        assertEquals("7.1234567891", new Binary64Value(7.1234567891).toJson().get("value").getAsString());
        assertEquals("4.9E-324", new Binary64Value(Double.MIN_VALUE).toJson().get("value").getAsString());
    }

    @Test void rejectsMalformedShapeAndNoncanonicalOrNonfiniteNumbers() {
        assertThrows(IllegalArgumentException.class, () -> Binary64Value.fromJson(null));
        for (String json : new String[]{"{}", "{\"value\":null}", "{\"value\":7.0}",
            "{\"value\":true}", "{\"value\":[]}", "{\"value\":{}}", "{\"value\":\"7.0\",\"extra\":1}"}) {
            assertThrows(IllegalArgumentException.class,
                () -> Binary64Value.fromJson(JsonParser.parseString(json).getAsJsonObject()), json);
        }
        for (String text : new String[]{"", " ", "x".repeat(33), "NaN", "Infinity", "-Infinity",
            "0x1.cp2", "7.0d", "7.0f", " 7.0", "7.0 ", "1.0E309", "1.0E-999",
            "-1.0E-999", "7", "7.00", "+7.0", "07.0", "7e0", "garbage"}) {
            var json = new JsonObject(); json.addProperty("value", text);
            assertThrows(IllegalArgumentException.class, () -> Binary64Value.fromJson(json), text);
        }
        for (double value : new double[]{Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Binary64Value(value));
    }

    @Test void encodedPayloadAndSchemaDoNotShareMutableState() {
        var value = new Binary64Value(7.0);
        var json = value.toJson(); json.addProperty("value", "8.0");
        assertEquals("7.0", value.toJson().get("value").getAsString());
        var schema = Binary64Value.schema(); schema.addProperty("root", "changed");
        assertEquals("binary64", Binary64Value.schema().get("root").getAsString());
    }
}
