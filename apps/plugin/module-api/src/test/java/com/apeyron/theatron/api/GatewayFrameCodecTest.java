package com.apeyron.theatron.api;

import static org.junit.jupiter.api.Assertions.*;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

final class GatewayFrameCodecTest {
    @Test
    void emitsTheCompleteCurrentProtocolEnvelope() {
        JsonObject payload = new JsonObject();
        payload.addProperty("schemaVersion", 1);
        JsonObject frame = JsonParser.parseString(
            GatewayFrameCodec.encode("content.capabilities", payload)).getAsJsonObject();

        assertEquals(2, frame.get("v").getAsInt());
        assertDoesNotThrow(() -> UUID.fromString(frame.get("id").getAsString()));
        assertEquals("content.capabilities", frame.get("type").getAsString());
        assertDoesNotThrow(() -> Instant.parse(frame.get("ts").getAsString()));
        assertEquals(payload, frame.getAsJsonObject("payload"));
        assertFalse(frame.has("t"));
    }

    @Test
    void keepsMarkupCharactersAtTheirOwnSizeSoBoundedFramesStayBounded() {
        JsonObject payload = new JsonObject();
        payload.addProperty("line", "<Steve> a & b = 'c'");

        assertTrue(GatewayFrameCodec.encode("diagnostics.log.snapshot", payload)
            .contains("\"line\":\"<Steve> a & b = 'c'\""));
    }
}
