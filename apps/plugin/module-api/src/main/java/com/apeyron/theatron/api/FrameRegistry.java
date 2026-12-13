package com.apeyron.theatron.api;

import com.google.gson.JsonObject;
import java.util.function.Consumer;

public interface FrameRegistry {
    Registration on(String type, Consumer<JsonObject> handler);
}
