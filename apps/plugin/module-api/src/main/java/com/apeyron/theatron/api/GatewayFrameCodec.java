package com.apeyron.theatron.api;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import java.time.Instant;
import java.util.UUID;

/** The gateway envelope encoder available to optional modules. */
public final class GatewayFrameCodec {
    /** HTML escaping would grow `<`, `>` and `&` sixfold and push bounded frames past the link's size cap. */
    private static final Gson JSON = new GsonBuilder().serializeNulls().disableHtmlEscaping().create();

    private GatewayFrameCodec() {}

    public static String encode(String type, JsonObject payload) {
        if (type == null || type.isBlank()) throw new IllegalArgumentException("frame type is required");
        JsonObject frame = new JsonObject();
        frame.addProperty("v", 2);
        frame.addProperty("id", UUID.randomUUID().toString());
        frame.addProperty("type", type);
        frame.addProperty("ts", Instant.now().toString());
        frame.add("payload", payload == null ? new JsonObject() : payload);
        return JSON.toJson(frame);
    }
}
